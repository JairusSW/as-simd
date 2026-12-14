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
	"strconv"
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
	if err != nil {
		panic(fmt.Errorf("%s %s: %w", v.name, name, err))
	}
	return out[0]
}

func assemblyString(memory []byte, pointer uint32) string {
	offset := uint64(pointer)
	if offset < 4 || offset > uint64(len(memory)) {
		return ""
	}
	size := uint64(binary.LittleEndian.Uint32(memory[offset-4 : offset]))
	if size > uint64(len(memory))-offset || size%2 != 0 {
		return ""
	}
	units := make([]uint16, min(size, 2048)/2)
	for i := range units {
		units[i] = binary.LittleEndian.Uint16(memory[offset+uint64(i)*2:])
	}
	return string(utf16.Decode(units))
}

func (v *variant) retain(value uint64) {
	if old := v.retained[v.slot]; old != 0 {
		_, err := v.instance.Invoke("__unpin", old)
		must(err)
	}
	v.retained[v.slot] = invoke(v, "__pin", value)
	v.slot = (v.slot + 1) & (len(v.retained) - 1)
}

func serialize(v *variant, model uint64) []byte {
	result := invoke(v, "serialize", model)
	lenBytes, ok := v.instance.Read(uint32(result-4), 4)
	if !ok {
		panic("serialized string header unreadable")
	}
	data, ok := v.instance.Read(uint32(result), binary.LittleEndian.Uint32(lenBytes))
	if !ok {
		panic("serialized string unreadable")
	}
	return data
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
	directValidation := phase == "validate-direct"
	if directValidation {
		phase = "validate"
	}
	if phase != "parse" && phase != "serialize" && phase != "validate" && phase != "all" {
		panic("invalid AS_SIMD_JSON_PHASE")
	}
	layout := os.Getenv("AS_SIMD_JSON_LAYOUT")
	if layout == "" {
		layout = "min"
	}
	checkRepeats := 0
	if setting := os.Getenv("AS_SIMD_JSON_CHECK_REPEATS"); setting != "" && order == "check" {
		var err error
		checkRepeats, err = strconv.Atoi(setting)
		if err != nil || checkRepeats < 1 {
			panic("AS_SIMD_JSON_CHECK_REPEATS must be a positive integer")
		}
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
		run(dir, name, order, rev, phase, profiles, input, src, out, checkRepeats, directValidation)
	}
	if order == "check" {
		if directValidation {
			fmt.Println("All Wago validators accepted the input documents.")
		} else {
			fmt.Println("All Wago typed models matched the first profile's serialization.")
		}
	}
}

func run(dir, model, order, rev, phase string, profiles []string, input, src []byte, out *json.Encoder, checkRepeats int, directValidation bool) {
	if directValidation && (!json.Valid(src) || checkRepeats != 0) {
		panic("direct validation requires a valid JSON input and does not check repeated typed parsing")
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	var variants []*variant
	var expected []byte
	for _, profile := range profiles {
		wasm, err := os.ReadFile(filepath.Join(dir, model+"-"+profile+".wasm"))
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(caller wago.Caller, call wago.HostCall) {
			memory := caller.Memory()
			message := assemblyString(memory, uint32(call.I32(0)))
			file := assemblyString(memory, uint32(call.I32(1)))
			panic(fmt.Sprintf("AssemblyScript abort in %s/%s, %q line %d column %d: %q",
				model, profile, file, call.I32(2), call.I32(3), message))
		}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		module, err := rt.Compile(wasm)
		if err != nil {
			panic(fmt.Errorf("compile %s/%s: %w", model, profile, err))
		}
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		v := &variant{name: profile, digest: fmt.Sprintf("%x", sha256.Sum256(wasm)), instance: instance}
		v.input = invoke(v, "__pin", invoke(v, "__new", uint64(len(input)), 2))
		if !instance.Write(uint32(v.input), input) {
			panic("input write failed")
		}
		if !directValidation {
			v.model = invoke(v, "__pin", invoke(v, "parse", v.input))
		}
		if (phase == "all" || phase == "validate") && invoke(v, "validate", v.input) != 1 {
			panic("JSON validation failed")
		}
		if !directValidation {
			data := serialize(v, v.model)
			if expected == nil {
				expected = bytes.Clone(data)
			} else if !bytes.Equal(data, expected) {
				panic("serialized output differs on " + model + " profile " + profile)
			}
		}
		variants = append(variants, v)
	}
	if order == "check" {
		for i := 0; i < checkRepeats; i++ {
			for _, v := range variants {
				v.retain(invoke(v, "parse", v.input))
			}
		}
		if checkRepeats > 0 {
			for _, v := range variants {
				latest := v.retained[(v.slot-1)&(len(v.retained)-1)]
				if !bytes.Equal(serialize(v, latest), expected) {
					panic("serialization after repeated parsing differs on " + model + " profile " + v.name)
				}
			}
		}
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
		row := map[string]any{
			"model": model, "profile": v.name, "phase": phase, "calls": calls, "length": len(src),
			"samplesNS": samples[i], "medianNS": sorted[4], "moduleSha256": v.digest,
			"inputSha256": fmt.Sprintf("%x", sha256.Sum256(src)), "order": order,
			"engine": "Wago", "revision": rev, "arch": runtime.GOARCH, "go": runtime.Version(),
		}
		noRailIR := os.Getenv("WAGO_RAILIR_DISABLE") == "1"
		noX8Pin := os.Getenv("WAGO_ARM64_NO_X8PIN") == "1"
		if noRailIR || noX8Pin {
			row["codegen"] = map[string]bool{"railIRDisabled": noRailIR, "arm64X8PinDisabled": noX8Pin}
		}
		must(out.Encode(row))
	}
}
