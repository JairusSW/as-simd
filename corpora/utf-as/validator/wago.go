package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/wago-org/wago"
)

type variant struct {
	profile, hash string
	instance      *wago.Instance
	base          uint32
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

// Enlarge the single wasm32 memory declaration. Preserve the Wasm code and
// record the original hash so receipts use the same binaries as the JS runner.
func reserveMemory(wasm []byte, capacity int) uint32 {
	for offset := 8; offset < len(wasm); {
		id := wasm[offset]
		offset++
		var size int
		for shift := 0; ; shift += 7 {
			next := wasm[offset]
			offset++
			size |= int(next&127) << shift
			if next < 128 {
				break
			}
		}
		if id == 5 {
			const page = 65536
			pages := (capacity + 16 + page - 1) / page
			if size != 3 || wasm[offset] != 1 || wasm[offset+1] != 0 ||
				int(wasm[offset+2])+pages >= 128 {
				panic("expected a small wasm32 memory without a maximum")
			}
			base := uint32(wasm[offset+2])*page + 3
			wasm[offset+2] += byte(pages)
			return base
		}
		offset += size
	}
	panic("module has no memory")
}

func (v variant) test(length int) bool {
	result, err := v.instance.Invoke("validateUtf8", uint64(v.base), uint64(length))
	must(err)
	return result[0] != 0
}

func checkPageEdge(v variant) {
	memory, err := v.instance.ExportedMemory("memory")
	must(err)
	pointer, err := v.instance.Invoke("scratchPointer")
	must(err)
	scratch := uint32(pointer[0])
	cases := []struct {
		available, length, lead int
		cleared                 bool
	}{
		{0, 1, -1, false}, {7, 8, 0, false}, {8, 9, 0, true}, {12, 17, -1, true},
		{63, 64, -1, false}, {64, 65, -1, false}, {64, 65, 63, true}, {128, 148, -1, true},
	}
	for range 256 {
		for _, test := range cases {
			data := memory.UnsafeBytes()
			size := len(data)
			start := size - test.available
			for i := start; i < size; i++ {
				data[i] = 65
			}
			if test.lead >= 0 {
				data[start+test.lead] = 0xc2
			}
			for i := range data[scratch : scratch+64] {
				data[scratch+uint32(i)] = 0x9c
			}
			_, err := v.instance.Invoke("validateUtf8", uint64(start), uint64(test.length))
			var trap *wago.TrapError
			if !errors.As(err, &trap) || trap.Code != wago.TrapLinMemOutOfBounds || len(memory.UnsafeBytes()) != size {
				panic(fmt.Sprintf("%s: expected a page-edge trap without growth: %+v, %v", v.profile, test, err))
			}
			want := byte(0x9c)
			if test.cleared {
				want = 0
			}
			for _, byte := range data[scratch : scratch+64] {
				if byte != want {
					panic(fmt.Sprintf("%s: wrong scratch contents after %+v", v.profile, test))
				}
			}
		}
	}
}

func main() {
	if len(os.Args) < 6 {
		panic("usage: validator-wago WASM_DIR PAYLOAD_DIR forward|reverse|check REVISION PROFILE...")
	}
	order, revision := os.Args[3], os.Args[4]
	if order != "forward" && order != "reverse" && order != "check" {
		panic("invalid run order")
	}
	roundBytes := 33554432
	if setting := os.Getenv("AS_SIMD_UTF8_ROUND_BYTES"); setting != "" {
		var err error
		roundBytes, err = strconv.Atoi(setting)
		must(err)
		if roundBytes <= 0 || roundBytes > 1073741824 {
			panic("invalid AS_SIMD_UTF8_ROUND_BYTES")
		}
	}
	profiles := os.Args[5:]
	if order == "reverse" {
		slices.Reverse(profiles)
	}
	type fixture struct {
		name  string
		bytes []byte
	}
	inputs := []fixture{
		{"ascii", []byte(strings.Repeat("The quick brown fox jumps over the lazy dog. ", 2048))},
		{"dense", []byte(strings.Repeat("你好世界，🎵🎶Здравствуй!", 2048))},
		{"mixed", []byte(strings.Repeat(strings.Repeat("Hello, AssemblyScript. ", 6)+"こんにちは! 🎵", 768))},
	}
	for _, name := range []string{"canada", "citm_catalog", "twitter"} {
		input, err := os.ReadFile(filepath.Join(os.Args[2], name+".min.json"))
		must(err)
		inputs = append(inputs, fixture{name, input})
	}
	if documents := os.Getenv("AS_SIMD_UTF8_FIXED_DOCS"); documents != "" {
		inputs = append(inputs,
			fixture{"pairs", []byte(strings.Repeat("Приветмир", 4096))},
			fixture{"triples", []byte(strings.Repeat("你好世界日本語", 4096))},
		)
		for _, name := range []string{"chinese", "japanese", "russian", "korean"} {
			input, err := os.ReadFile(filepath.Join(documents, name+".html"))
			must(err)
			inputs = append(inputs, fixture{name, input})
		}
	}
	capacity := 0
	for _, in := range inputs {
		capacity = max(capacity, len(in.bytes))
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	var variants []variant
	managedInput := os.Getenv("AS_SIMD_UTF8_MANAGED_INPUT") == "1"
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(os.Args[1], profile+".wasm"))
		must(err)
		hash := fmt.Sprintf("%x", sha256.Sum256(wasm))
		var base uint32
		if !managedInput {
			base = reserveMemory(wasm, capacity)
		}
		module, err := rt.Compile(wasm)
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
			panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
		}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		if managedInput {
			ptr, err := instance.Invoke("__new", uint64(capacity+16), 1)
			must(err)
			_, err = instance.Invoke("__pin", ptr[0])
			must(err)
			base = uint32(ptr[0]) + 3
		}
		variants = append(variants, variant{profile, hash, instance, base})
	}
	if order == "check" && os.Getenv("AS_SIMD_UTF8_PAGE_EDGE") == "1" {
		for _, v := range variants {
			checkPageEdge(v)
		}
		fmt.Println("Wago preserved page-edge traps and scratch writes across 2048 calls per module.")
		return
	}
	out := json.NewEncoder(os.Stdout)
	for _, input := range inputs {
		want := utf8.Valid(input.bytes)
		length := len(input.bytes)
		for _, v := range variants {
			if !v.instance.Write(v.base, input.bytes) || v.test(length) != want {
				panic(v.profile + ": failed " + input.name)
			}
			at := min(255, length-1)
			if !v.instance.Write(v.base+uint32(at), []byte{255}) || v.test(length) ||
				!v.instance.Write(v.base+uint32(at), input.bytes[at:at+1]) {
				panic(v.profile + ": accepted a malformed sequence or could not restore input")
			}
		}
		if order == "check" {
			continue
		}
		calls := (roundBytes + length - 1) / length
		samples := make([][]int64, len(variants))
		for round := 0; round < 11; round++ {
			for i := range variants {
				j := (round + i) % len(variants)
				start := time.Now()
				for k := 0; k < calls; k++ {
					variants[j].test(length)
				}
				if round >= 2 {
					samples[j] = append(samples[j], time.Since(start).Nanoseconds())
				}
			}
		}
		for i, v := range variants {
			values := slices.Clone(samples[i])
			slices.Sort(values)
			must(out.Encode(map[string]any{
				"arch": runtime.GOARCH, "go": runtime.Version(), "revision": revision, "order": order,
				"name": input.name, "profile": v.profile, "length": length, "calls": calls,
				"inputSha256":  fmt.Sprintf("%x", sha256.Sum256(input.bytes)),
				"moduleSha256": v.hash, "samplesNS": samples[i], "medianNS": values[4],
			}))
		}
	}
	if order == "check" {
		fmt.Println("All Wago validators matched Go's UTF-8 oracle.")
	}
}
