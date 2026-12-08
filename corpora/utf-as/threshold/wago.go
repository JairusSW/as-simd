package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"time"
	"unicode/utf16"
	"unicode/utf8"

	"github.com/wago-org/wago"
)

type variant struct {
	name, hash string
	instance   *wago.Instance
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) < 5 {
		panic("usage: utf-threshold-wago WASM_DIR PAYLOAD_DIR forward|reverse|check WAGO_REVISION [PROFILE...]")
	}
	order, revision := os.Args[3], os.Args[4]
	if order != "forward" && order != "reverse" && order != "check" {
		panic("unknown order " + order)
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	profiles := []string{"plain", "0", "share", "sign", "both", "hand", "hand-auto"}
	if len(os.Args) > 5 {
		profiles = slices.Clone(os.Args[5:])
	}
	if order == "reverse" {
		slices.Reverse(profiles)
	}
	var variants []variant
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(os.Args[1], profile+".wasm"))
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
			panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
		}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		module, err := rt.Compile(wasm)
		must(err)
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		variants = append(variants, variant{profile, fmt.Sprintf("%x", sha256.Sum256(wasm)), instance})
	}

	type fixture struct {
		name  string
		input []byte
	}
	inputs := []fixture{
		{"ascii", []byte(strings.Repeat("The quick brown fox jumps over the lazy dog. ", 1024))},
		{"mixed", []byte(strings.Repeat("Здравствуй! 你好世界! 🎵🎶 Hello, mixed text. ", 1024))},
	}
	if os.Getenv("UTF_BENCH_SURROGATES") == "1" {
		for _, seed := range []string{"𐐷🎵🚀𠮷𝄞", "a🎵é中𐐷b🚀ø好𝄞"} {
			inputs = append(inputs, fixture{seed, []byte(strings.Repeat(seed, 1024))})
		}
	}
	if os.Getenv("UTF_BENCH_FIXED_WIDTH") == "1" {
		for _, seed := range []string{"世界漢字中文東京京都。", "ПриветмирЗдравствуй", "Heading. Heading. 世界漢字中文東京京都。"} {
			inputs = append(inputs, fixture{seed, []byte(strings.Repeat(seed, 1024))})
		}
	}
	fixtureDir := os.Args[2]
	names, extension := []string{"canada", "citm_catalog", "twitter"}, ".min.json"
	if wikipedia := os.Getenv("UTF_BENCH_WIKIPEDIA"); wikipedia != "" {
		inputs = nil
		fixtureDir = wikipedia
		names, extension = []string{"chinese", "english", "japanese", "russian"}, ".html"
	}
	for _, name := range names {
		input, err := os.ReadFile(filepath.Join(fixtureDir, name+extension))
		must(err)
		inputs = append(inputs, fixture{name, input})
	}
	if os.Getenv("UTF_BENCH_LATE_RUNS") == "1" {
		const heading = "English heading. "
		const run = "𐐷🎵🚀𠮷𝄞"
		inputs = append(inputs,
			fixture{"after-ascii", []byte(strings.Repeat(heading, 256) + strings.Repeat(run, 2048))},
			fixture{"after-bmp", []byte(strings.Repeat("漢字中文。", 256) + strings.Repeat(run, 2048))},
			fixture{"repeated-runs", []byte(strings.Repeat(strings.Repeat(heading, 16)+strings.Repeat(run, 32), 64))})
	}
	out := json.NewEncoder(os.Stdout)
	for _, in := range inputs {
		if !utf8.Valid(in.input) {
			panic("invalid UTF-8 fixture " + in.name)
		}
		units := utf16.Encode([]rune(string(in.input)))
		expected := make([]byte, 0, len(units)*2)
		for _, unit := range units {
			expected = binary.LittleEndian.AppendUint16(expected, unit)
		}
		const roundBytes = 16 * 1024 * 1024
		calls := (roundBytes + len(in.input) - 1) / len(in.input)
		stride := uint64((len(in.input) + 31) &^ 15)
		addresses := make([][3]uint64, len(variants))
		for i, v := range variants {
			ptr, err := v.instance.Invoke("__new", stride+uint64(len(expected))+64, 1)
			must(err)
			pin, err := v.instance.Invoke("__pin", ptr[0])
			must(err)
			base := pin[0]
			addresses[i] = [3]uint64{base, uint64(len(in.input)), base + stride}
			if !v.instance.Write(uint32(base), in.input) {
				panic("cannot store input")
			}
			n, err := v.instance.Invoke("utf8_to_utf16le", addresses[i][:]...)
			must(err)
			data, ok := v.instance.Read(uint32(base+stride), uint32(len(expected)))
			if !ok || n[0] != uint64(len(units)) || !bytes.Equal(data, expected) {
				panic(v.name + " output disagrees with Go UTF-16 on " + in.name)
			}
		}
		if order != "check" {
			samples := make([][]int64, len(variants))
			for round := 0; round < 11; round++ {
				for i := range variants {
					slot := (i + round) % len(variants)
					v := variants[slot]
					start := time.Now()
					for j := 0; j < calls; j++ {
						_, err := v.instance.Invoke("utf8_to_utf16le", addresses[slot][:]...)
						must(err)
					}
					if round >= 2 {
						samples[slot] = append(samples[slot], time.Since(start).Nanoseconds())
					}
				}
			}
			for i, v := range variants {
				sorted := slices.Clone(samples[i])
				slices.Sort(sorted)
				must(out.Encode(map[string]any{
					"input": in.name, "inputBytes": len(in.input), "calls": calls,
					"variant": v.name, "samplesNS": samples[i], "medianNS": sorted[4],
					"inputSha256": fmt.Sprintf("%x", sha256.Sum256(in.input)), "moduleSha256": v.hash,
					"revision": revision, "arch": runtime.GOARCH, "go": runtime.Version(), "order": order,
				}))
			}
		}
		for i, v := range variants {
			_, err := v.instance.Invoke("__unpin", addresses[i][0])
			must(err)
		}
	}
	if order == "check" {
		fmt.Println("All Wago decoder variants matched Go UTF-16.")
	}
}
