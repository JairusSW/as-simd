package main

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"time"

	"github.com/wago-org/wago"
)

type fixture struct {
	Name, Dir, File, Kernel, Sha256 string
	Units, Want, Length             int
}

type variant struct {
	profile, hash string
	instance      *wago.Instance
	base          uint64
}

func check(err error) {
	if err != nil {
		panic(err)
	}
}

func (v variant) run(f fixture) uint64 {
	result, err := v.instance.Invoke(f.Kernel, v.base, uint64(f.Units))
	check(err)
	return result[0]
}

func main() {
	if len(os.Args) < 6 || (os.Args[3] != "forward" && os.Args[3] != "reverse") {
		panic("usage: wago WASM_DIR INPUT_DIR forward|reverse REVISION PROFILE...")
	}
	dir, inputs, order, revision := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
	profiles := os.Args[5:]
	if order == "reverse" {
		slices.Reverse(profiles)
	}
	manifest, err := os.ReadFile(filepath.Join(inputs, "manifest.json"))
	check(err)
	var fixtures []fixture
	check(json.Unmarshal(manifest, &fixtures))
	capacity := 0
	for _, f := range fixtures {
		capacity = max(capacity, f.Length)
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	var variants []variant
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(dir, profile+".wasm"))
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
		ptr, err := instance.Invoke("__new", uint64(capacity+16), 1)
		check(err)
		pin, err := instance.Invoke("__pin", ptr[0])
		check(err)
		variants = append(variants, variant{profile, fmt.Sprintf("%x", sha256.Sum256(wasm)), instance, pin[0] + 3})
	}
	out := json.NewEncoder(os.Stdout)
	for _, f := range fixtures {
		bytes, err := os.ReadFile(filepath.Join(inputs, f.File))
		check(err)
		if len(bytes) != f.Length || fmt.Sprintf("%x", sha256.Sum256(bytes)) != f.Sha256 {
			panic("input does not match manifest")
		}
		calls := (8388608 + f.Length - 1) / f.Length
		samples := make([][]int64, len(variants))
		for _, v := range variants {
			if !v.instance.Write(uint32(v.base), bytes) || v.run(f) != uint64(f.Want) {
				panic(v.profile + " incorrect result for " + f.File)
			}
		}
		for round := 0; round < 11; round++ {
			for i := range variants {
				j := (i + round) % len(variants)
				v := variants[j]
				start := time.Now()
				for k := 0; k < calls; k++ {
					v.run(f)
				}
				if round >= 2 {
					samples[j] = append(samples[j], time.Since(start).Nanoseconds())
				}
			}
		}
		for i, v := range variants {
			sorted := slices.Clone(samples[i])
			slices.Sort(sorted)
			check(out.Encode(map[string]any{
				"arch": runtime.GOARCH, "go": runtime.Version(), "revision": revision, "order": order,
				"name": f.Name, "dir": f.Dir, "length": f.Length, "calls": calls, "inputSha256": f.Sha256,
				"profile": v.profile, "moduleSha256": v.hash, "samplesNS": samples[i], "medianNS": sorted[4],
			}))
		}
	}
}
