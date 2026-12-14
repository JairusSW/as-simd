package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/wago-org/wago"
)

type profile struct {
	Name      string    `json:"name"`
	Hash      string    `json:"sha256"`
	SamplesNS []float64 `json:"samplesNS"`
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func hash(data []byte) string {
	digest := sha256.Sum256(data)
	return hex.EncodeToString(digest[:])
}

func main() {
	if len(os.Args) != 5 || (os.Args[3] != "forward" && os.Args[3] != "reverse") {
		panic("usage: compare-scan-wago WASM_DIR INPUT ORDER REVISION")
	}
	root, path, order, revision := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
	source, err := os.ReadFile(path)
	must(err)
	if len(source) == 0 {
		panic("empty input")
	}
	payload := make([]byte, 1048576)
	for i := 0; i < len(payload); i += copy(payload[i:], source) {
	}
	names := []string{"plain", "control", "hand", "simd", "mixed"}
	if profiles := os.Getenv("AS_SIMD_COMPARE_PROFILES"); profiles != "" {
		names = strings.Fields(profiles)
	}
	hitMask := byte(1)
	if os.Getenv("AS_SIMD_COMPARE_HIT") == "high-bit" {
		hitMask = 128
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	instances := make([]*wago.Instance, len(names))
	results := make([]profile, len(names))
	addresses := make([][2]uint64, len(names))
	for i, name := range names {
		wasm, err := os.ReadFile(filepath.Join(root, name+".wasm"))
		must(err)
		module, err := rt.Compile(wasm)
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, _ wago.HostCall) { panic("AssemblyScript abort") }).
			Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		ptr, err := instance.Invoke("__new", uint64(2097201), 1)
		must(err)
		_, err = instance.Invoke("__pin", ptr[0])
		must(err)
		addresses[i] = [2]uint64{ptr[0] + 1, ptr[0] + 1048597}
		instances[i] = instance
		results[i] = profile{Name: name, Hash: hash(wasm)}
	}
	encode := json.NewEncoder(os.Stdout)
	kernels := []struct {
		name string
		lane int
	}{{"commonPrefix", 1}, {"commonUtf16", 2}, {"unchangedRecords", 16}}
	for _, size := range []int{64, 65536, 1048576} {
		for _, hit := range []int{0, size / 2, -1} {
			for i, instance := range instances {
				a, b := uint32(addresses[i][0]), uint32(addresses[i][1])
				if !instance.Write(a, payload[:size]) || !instance.Write(b, payload[:size]) {
					panic("cannot write operands")
				}
				if hit >= 0 && !instance.Write(b+uint32(hit), []byte{payload[hit] ^ hitMask}) {
					panic("cannot write mismatch")
				}
			}
			scanned := size
			if hit >= 0 {
				scanned = hit&^15 + 16
			}
			calls := min(32768, (8388608+scanned-1)/scanned)
			for _, kernel := range kernels {
				want := size
				if hit >= 0 {
					want = hit - hit%kernel.lane
				}
				run := func(i int) uint64 {
					ret, err := instances[i].Invoke(kernel.name, 0, addresses[i][0], addresses[i][1], uint64(size))
					must(err)
					return ret[0]
				}
				for i := range names {
					results[i].SamplesNS = nil
					if run(i) != uint64(want) {
						panic(fmt.Sprintf("wrong result for %s %s %d %d", kernel.name, names[i], size, hit))
					}
				}
				for round := -3; round < 9; round++ {
					sequence := make([]int, len(names))
					for i := range sequence {
						sequence[i] = (i + round + len(names)) % len(names)
					}
					if order == "reverse" {
						slices.Reverse(sequence)
					}
					for _, i := range sequence {
						start := time.Now()
						var total uint64
						for j := 0; j < calls; j++ {
							total += run(i)
						}
						ns := time.Since(start).Nanoseconds()
						if total != uint64(want*calls) {
							panic("wrong timed result")
						}
						if round >= 0 {
							results[i].SamplesNS = append(results[i].SamplesNS, float64(ns))
						}
					}
				}
				must(encode.Encode(map[string]any{"engine": "Wago", "revision": revision,
					"inputSha256": hash(source), "order": order, "kernel": kernel.name, "bytes": size,
					"hit": hit, "hitMask": hitMask, "calls": calls, "scanned": scanned, "profiles": results}))
			}
		}
	}
}
