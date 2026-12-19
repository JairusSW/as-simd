package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"strconv"
	"time"

	"github.com/wago-org/wago"
)

type variant struct {
	hash            string
	instance        *wago.Instance
	base, dst, a, b uint64
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if (len(os.Args) != 7 && len(os.Args) != 8) || (os.Args[4] != "separate" && os.Args[4] != "alias") ||
		(os.Args[5] != "arm64" && os.Args[5] != "x64") {
		panic("usage: wago FIRST.wasm SECOND.wasm INPUT separate|alias arm64|x64 REVISION [chains|feedback]")
	}
	names := []string{"countedLuma", "byteLuma", "byteFloat"}
	if len(os.Args) == 8 {
		if os.Args[7] != "chains" && os.Args[7] != "feedback" {
			panic("unknown corpus")
		}
		if os.Args[7] == "chains" {
			names = []string{"pcmMixChain", "lumaMaskChain", "floatBlendChain"}
		} else {
			names = []string{"xorFeedback", "thresholdFeedback", "floatFeedback"}
		}
	}
	length := 1048576
	if value := os.Getenv("AS_SIMD_LENGTH"); value != "" {
		parsed, err := strconv.Atoi(value)
		check(err)
		if parsed < 65536 || parsed > 1048576 || parsed&(parsed-1) != 0 {
			panic("AS_SIMD_LENGTH must be a power of two from 65536 through 1048576")
		}
		length = parsed
	}
	callsPerRound := 16 * 1048576 / length
	capacity := length*4 + 65536
	corpus, err := os.ReadFile(os.Args[3])
	check(err)
	if len(corpus) == 0 {
		panic("empty input")
	}
	initial := make([]byte, capacity)
	for i := range initial {
		initial[i] = corpus[i%len(corpus)]
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	variants := make([]variant, 0, 2)
	hashes := make([]string, 0, 2)
	for _, path := range os.Args[1:3] {
		wasm, err := os.ReadFile(path)
		check(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, _ wago.HostCall) {
			panic("AssemblyScript abort")
		}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		module, err := rt.Compile(wasm)
		check(err)
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		check(err)
		defer instance.Close()
		ptr, err := instance.Invoke("__new", uint64(capacity), 1)
		check(err)
		pin, err := instance.Invoke("__pin", ptr[0])
		check(err)
		base := pin[0]
		if !instance.Write(uint32(base), initial) {
			panic("cannot initialize memory")
		}
		dst := base + uint64(3*length)
		if os.Args[4] == "alias" {
			dst = base
		}
		hash := fmt.Sprintf("%x", sha256.Sum256(wasm))
		variants = append(variants, variant{hash, instance, base, dst, base, base + uint64(length+16)})
		hashes = append(hashes, hash)
	}
	inputHash := fmt.Sprintf("%x", sha256.Sum256(corpus))
	out := json.NewEncoder(os.Stdout)
	for _, name := range names {
		bound := uint64(length)
		if name == "countedLuma" || len(os.Args) == 8 {
			bound /= 16
		}
		run := func(v variant) {
			_, err := v.instance.Invoke(name, v.dst, v.a, v.b, bound)
			check(err)
		}
		for _, v := range variants {
			run(v)
		}
		first, ok := variants[0].instance.Read(uint32(variants[0].base), uint32(capacity))
		if !ok {
			panic("cannot read first memory")
		}
		second, ok := variants[1].instance.Read(uint32(variants[1].base), uint32(capacity))
		if !ok || !bytes.Equal(first, second) {
			panic("different complete memory for " + name)
		}
		samples := make([][]float64, 0, 9)
		for round := -2; round < 9; round++ {
			elapsed := []float64{0, 0}
			order := []int{0, 1}
			if round%2 != 0 {
				order[0], order[1] = 1, 0
			}
			for _, index := range order {
				start := time.Now()
				for i := 0; i < callsPerRound; i++ {
					run(variants[index])
				}
				elapsed[index] = float64(time.Since(start).Nanoseconds()) / 1e6
			}
			if round >= 0 {
				samples = append(samples, elapsed)
			}
		}
		check(out.Encode(map[string]any{
			"name": name, "arch": os.Args[5], "goarch": runtime.GOARCH,
			"engine": "Wago", "go": runtime.Version(), "revision": os.Args[6],
			"length": length, "placement": os.Args[4], "callsPerRound": callsPerRound,
			"inputSha256": inputHash, "moduleSha256": hashes, "samples": samples,
		}))
	}
}
