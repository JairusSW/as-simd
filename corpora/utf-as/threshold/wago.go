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

type fixture struct {
	name  string
	input []byte
}

type conversion struct {
	input, expected   []byte
	units, length     int
	method, direction string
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

	batch := os.Getenv("UTF_BENCH_NATIVE_BATCH")
	bmpStores := batch == "encode-bmp-stores"
	swarBMPHeading := batch == "scalar-bmp-heading"
	swarBMPEntry := batch == "scalar-bmp-entry" || swarBMPHeading
	swarBMP := batch == "scalar-bmp" || swarBMPEntry
	encodeOnly := bmpStores || batch == "encode" || batch == "encode-masks" || batch == "encode-hybrid" || batch == "encode-two"
	batched := batch == "1" || batch == "decode" || encodeOnly || swarBMP
	encodeInstalled := os.Getenv("UTF_BENCH_ENCODE_ONLY") == "1"
	if batched && encodeInstalled {
		panic("select either the installed encoder or a batched benchmark")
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
	if batched {
		inputs = []fixture{
			{"ASCII", []byte(strings.Repeat("The quick brown fox jumps over the lazy dog. ", 456)[:20480])},
			{"Supplementary", []byte(strings.Repeat("𐐷🎵🚀𠮷𝄞", 1024))},
		}
		names = []string{"canada", "twitter"}
	} else if wikipedia := os.Getenv("UTF_BENCH_WIKIPEDIA"); wikipedia != "" {
		inputs = nil
		fixtureDir = wikipedia
		names, extension = []string{"chinese", "english", "japanese", "russian"}, ".html"
	}
	for _, name := range names {
		input, err := os.ReadFile(filepath.Join(fixtureDir, name+extension))
		must(err)
		label := name
		if batched {
			if name == "canada" {
				label = "Canada JSON"
			} else {
				label = "Twitter JSON"
			}
		}
		inputs = append(inputs, fixture{label, input})
	}
	if batched {
		input, err := os.ReadFile(filepath.Join(os.Getenv("UTF_BENCH_WIKIPEDIA"), "chinese.html"))
		must(err)
		inputs = append(inputs, fixture{"Chinese HTML", input})
		if (encodeOnly && batch != "encode-hybrid") || swarBMP {
			inputs = append(inputs, fixture{"Three-byte BMP", []byte(strings.Repeat("世界漢字中文東京京都。", 1024))})
		}
		if swarBMPEntry {
			inputs = append(inputs, fixture{"Three-byte after ASCII", []byte(strings.Repeat("English heading. ", 256) + strings.Repeat("世界漢字中文東京京都。", 1024))})
		}
		if swarBMPHeading || bmpStores {
			inputs = append(inputs, fixture{"Three-byte after short ASCII", []byte("Heading: " + strings.Repeat("世界漢字中文東京京都。", 1024))})
		}
		if bmpStores || batch == "encode-masks" || batch == "encode-two" || swarBMP {
			inputs = append(inputs, fixture{"Mixed BMP widths", []byte(strings.Repeat("a世Жéb界ø語", 1024))})
		}
	}
	if batch == "encode-two" {
		cyrillic := strings.Repeat("ПриветмирЗдравствуй", 1024)
		russian, err := os.ReadFile(filepath.Join(os.Getenv("UTF_BENCH_WIKIPEDIA"), "russian.html"))
		must(err)
		inputs = append(inputs,
			fixture{"Two-byte text", []byte(cyrillic)},
			fixture{"Two-byte after ASCII", []byte(strings.Repeat("English heading. ", 256) + cyrillic)},
			fixture{"Russian HTML", russian})
	}
	if os.Getenv("UTF_BENCH_LATE_RUNS") == "1" || batch == "encode-hybrid" {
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
		littleEndian := make([]byte, 0, len(units)*2)
		for _, unit := range units {
			littleEndian = binary.LittleEndian.AppendUint16(littleEndian, unit)
		}
		decode := conversion{in.input, littleEndian, len(in.input), len(units), "utf8_to_utf16le", ""}
		if batched {
			decode.method = "decodeBatch"
			decode.direction = "UTF-8 to UTF-16"
		}
		if !encodeOnly && !encodeInstalled {
			measure(out, variants, in.name, decode, order, revision)
		}
		if batch == "1" || encodeOnly || swarBMP {
			encode := conversion{littleEndian, in.input, len(units), len(in.input), "encodeBatch", "UTF-16 to UTF-8"}
			measure(out, variants, in.name, encode, order, revision)
		} else if encodeInstalled {
			encode := conversion{littleEndian, in.input, len(units), len(in.input), "utf16le_to_utf8", ""}
			measure(out, variants, in.name, encode, order, revision)
		}
	}
	if order == "check" {
		fmt.Println("All Wago UTF variants matched Go.")
	}
}

func measure(out *json.Encoder, variants []variant, fixture string, cv conversion, order, revision string) {
	const roundBytes = 16 * 1024 * 1024
	calls := (roundBytes + len(cv.input) - 1) / len(cv.input)
	stride := uint64((len(cv.input) + 31) &^ 15)
	capacity := len(cv.expected)
	if cv.direction != "" {
		capacity = max(capacity, 2*len(cv.input))
	}
	addresses := make([][]uint64, len(variants))
	for i, v := range variants {
		ptr, err := v.instance.Invoke("__new", stride+uint64(capacity)+64, 1)
		must(err)
		pin, err := v.instance.Invoke("__pin", ptr[0])
		must(err)
		base := pin[0]
		addresses[i] = []uint64{base, uint64(cv.units), base + stride}
		if cv.direction != "" {
			addresses[i] = append(addresses[i], 1)
		}
		if !v.instance.Write(uint32(base), cv.input) {
			panic("cannot store input")
		}
		n, err := v.instance.Invoke(cv.method, addresses[i]...)
		must(err)
		data, ok := v.instance.Read(uint32(base+stride), uint32(len(cv.expected)))
		if !ok || n[0] != uint64(cv.length) || !bytes.Equal(data, cv.expected) {
			panic(v.name + " output disagrees with Go on " + fixture)
		}
	}
	if order != "check" {
		samples := make([][]int64, len(variants))
		for round := 0; round < 11; round++ {
			for i := range variants {
				slot := (i + round) % len(variants)
				v := variants[slot]
				start := time.Now()
				if cv.direction != "" {
					addresses[slot][3] = uint64(calls)
					total, err := v.instance.Invoke(cv.method, addresses[slot]...)
					must(err)
					if total[0] != uint64(calls*cv.length) {
						panic("incorrect batch total")
					}
				} else {
					for j := 0; j < calls; j++ {
						_, err := v.instance.Invoke(cv.method, addresses[slot]...)
						must(err)
					}
				}
				if round >= 2 {
					samples[slot] = append(samples[slot], time.Since(start).Nanoseconds())
				}
			}
		}
		for i, v := range variants {
			sorted := slices.Clone(samples[i])
			slices.Sort(sorted)
			row := map[string]any{
				"input": fixture, "inputBytes": len(cv.input), "calls": calls,
				"variant": v.name, "samplesNS": samples[i], "medianNS": sorted[4],
				"inputSha256": fmt.Sprintf("%x", sha256.Sum256(cv.input)), "moduleSha256": v.hash,
				"revision": revision, "arch": runtime.GOARCH, "go": runtime.Version(), "order": order,
			}
			if cv.direction != "" {
				row["direction"] = cv.direction
			}
			must(out.Encode(row))
		}
	}
	for i, v := range variants {
		_, err := v.instance.Invoke("__unpin", addresses[i][0])
		must(err)
	}
}
