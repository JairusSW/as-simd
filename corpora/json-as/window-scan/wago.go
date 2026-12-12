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
	"time"
	"unicode/utf16"

	"github.com/wago-org/wago"
)

type variant struct {
	name     string
	digest   string
	instance *wago.Instance
	input    uint64
	model    uint64
	retained [8]uint64
	slot     int
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func invoke(v *variant, name string, args ...uint64) uint64 {
	out, err := v.instance.Invoke(name, args...)
	must(err)
	return out[0]
}

func (v *variant) retain(value uint64) {
	if old := v.retained[v.slot]; old != 0 {
		_, err := v.instance.Invoke("__unpin", old)
		must(err)
	}
	v.retained[v.slot] = invoke(v, "__pin", value)
	v.slot = (v.slot + 1) & (len(v.retained) - 1)
}

func main() {
	if len(os.Args) < 5 || len(os.Args) == 6 {
		panic("usage: json-model-wago WASM_DIR PAYLOAD_DIR forward|reverse|check WAGO_REVISION [MODEL PROFILE...]")
	}
	dir, corpus, order, rev := os.Args[1], os.Args[2], os.Args[3], os.Args[4]
	if order != "forward" && order != "reverse" && order != "check" {
		panic("invalid run order")
	}
	phase := os.Getenv("AS_SIMD_JSON_PHASE")
	if phase == "" {
		phase = "parse"
	}
	if phase != "parse" && phase != "serialize" && phase != "validate" && phase != "all" {
		panic("invalid AS_SIMD_JSON_PHASE")
	}
	layout := os.Getenv("AS_SIMD_JSON_LAYOUT")
	if layout == "" {
		layout = "min"
	}
	out := json.NewEncoder(os.Stdout)
	names := []string{"canada", "citm_catalog", "twitter"}
	profiles := []string{"plain", "0", "1", "prefix4"}
	if len(os.Args) > 5 {
		names, profiles = os.Args[5:6], os.Args[6:]
	}
	for _, name := range names {
		src, err := os.ReadFile(filepath.Join(corpus, name+"."+layout+".json"))
		must(err)
		units := utf16.Encode([]rune(string(src)))
		input := make([]byte, 0, len(units)*2)
		for _, u := range units {
			input = binary.LittleEndian.AppendUint16(input, u)
		}
		run(dir, name, order, rev, phase, profiles, input, src, out)
	}
	if order == "check" {
		fmt.Println("All Wago typed models matched the first profile's serialization.")
	}
}

func run(dir, model, order, rev, phase string, profiles []string, input, src []byte, out *json.Encoder) {
	rt := wago.NewRuntime()
	defer rt.Close()
	var variants []*variant
	var expected []byte
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(dir, model+"-"+profile+".wasm"))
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
		v := &variant{name: profile, digest: fmt.Sprintf("%x", sha256.Sum256(wasm)), instance: instance}
		v.input = invoke(v, "__pin", invoke(v, "__new", uint64(len(input)), 2))
		if !instance.Write(uint32(v.input), input) {
			panic("input write failed")
		}
		v.model = invoke(v, "__pin", invoke(v, "parse", v.input))
		if (phase == "all" || phase == "validate") && invoke(v, "validate", v.input) != 1 {
			panic("JSON validation failed")
		}
		result := invoke(v, "serialize", v.model)
		lenBytes, ok := instance.Read(uint32(result-4), 4)
		if !ok {
			panic("serialized string header unreadable")
		}
		data, ok := instance.Read(uint32(result), binary.LittleEndian.Uint32(lenBytes))
		if !ok {
			panic("serialized string unreadable")
		}
		if expected == nil {
			expected = bytes.Clone(data)
		} else if !bytes.Equal(data, expected) {
			panic("serialized output differs on " + model + " profile " + profile)
		}
		variants = append(variants, v)
	}
	if order == "check" {
		return
	}
	if order == "reverse" {
		slices.Reverse(variants)
	}
	phases := []string{phase}
	if phase == "all" {
		phases = []string{"parse", "serialize", "validate"}
	}
	for _, stage := range phases {
		measure(variants, stage, order, model, rev, input, src, out)
	}
}

func measure(variants []*variant, phase, order, model, rev string, input, src []byte, out *json.Encoder) {
	calls := max(2, min(32, (4194304+len(input)-1)/len(input)))
	samples := make([][]int64, len(variants))
	for round := 0; round < 11; round++ {
		for i := range variants {
			index := (i + round) % len(variants)
			v := variants[index]
			start := time.Now()
			for c := 0; c < calls; c++ {
				switch phase {
				case "validate":
					if invoke(v, phase, v.input) != 1 {
						panic("Rejected an input during validation")
					}
				case "serialize":
					v.retain(invoke(v, phase, v.model))
				default:
					v.retain(invoke(v, phase, v.input))
				}
			}
			if round >= 2 {
				samples[index] = append(samples[index], time.Since(start).Nanoseconds())
			}
		}
	}
	for i, v := range variants {
		sorted := slices.Clone(samples[i])
		slices.Sort(sorted)
		must(out.Encode(map[string]any{
			"model": model, "profile": v.name, "phase": phase, "calls": calls, "length": len(src),
			"samplesNS": samples[i], "medianNS": sorted[4], "moduleSha256": v.digest,
			"inputSha256": fmt.Sprintf("%x", sha256.Sum256(src)), "order": order,
			"engine": "Wago", "revision": rev, "arch": runtime.GOARCH, "go": runtime.Version(),
		}))
	}
}
