package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"time"

	"github.com/wago-org/wago"
)

const maxSize = 1024 * 1024
const pageSize = 65536
const published1024 = "42214739f095a406f3fc83deb889744ac00df831c10daa55189b5d121c855af7"

type variant struct {
	name, hash string
	instance   *wago.Instance
	start      uint64
}

// The original modules have one memory without a declared maximum. Increase
// its initial size to match the JS runner's memory.grow, leaving code intact.
func reserveMemory(wasm []byte) uint64 {
	for offset := 8; offset < len(wasm); {
		id := wasm[offset]
		offset++
		var size int
		for shift := 0; ; shift += 7 {
			b := wasm[offset]
			offset++
			size |= int(b&127) << shift
			if b < 128 {
				break
			}
		}
		if id == 5 {
			if size != 3 || wasm[offset] != 1 || wasm[offset+1] != 0 || wasm[offset+2] > 100 {
				panic("expected one wasm32 memory with a small minimum and no maximum")
			}
			start := uint64(wasm[offset+2]) * pageSize
			wasm[offset+2] += (maxSize + 32 + pageSize - 1) / pageSize
			return start
		}
		offset += size
	}
	panic("module has no memory")
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func (v variant) run(size int) {
	_, err := v.instance.Invoke("hash", v.start, uint64(size), v.start+maxSize)
	must(err)
}

func (v variant) digest() string {
	result, ok := v.instance.Read(uint32(v.start+maxSize), 32)
	if !ok {
		panic("cannot read digest")
	}
	return hex.EncodeToString(result)
}

func main() {
	const usage = "usage: blake3-wago WASM_DIR forward|reverse|check WAGO_REVISION [all|shuffles|word-values|assignments|reuse|locals|scopes|scratch|arithmetic|combined|offsets|privacy|schedule|pressure|rotate|columns|columns-auto|transpose|scalar-batches|scalar-arm64|scalar-portable|batch-tree|batch-partial|batch-partial-boundary|batch-three|batch-parents|batch-pair|batch-pair-tail|batch-remainder|batch-remainder-default]"
	if len(os.Args) < 4 || len(os.Args) > 5 ||
		(os.Args[2] != "forward" && os.Args[2] != "reverse" && os.Args[2] != "check") {
		panic(usage)
	}
	order, revision := os.Args[2], os.Args[3]
	rt := wago.NewRuntime()
	defer rt.Close()
	input := make([]byte, maxSize)
	for i := range input {
		input[i] = byte(i % 251)
	}
	var variants []variant
	profiles := []string{"plain-simd", "upstream-swar", "optimized-simd"}
	nativeSchedules := false
	scalarBatches := false
	if len(os.Args) == 5 {
		switch os.Args[4] {
		case "all":
			profiles = append(profiles, "polyfill", "optimized-swar")
		case "shuffles":
			profiles = append(profiles, "boxed-shuffle", "packed-shuffle", "constant-shuffle")
		case "word-values":
			profiles = append(profiles, "boxed-shuffle", "packed-shuffle", "constant-shuffle", "word-values")
		case "assignments":
			profiles = append(profiles, "word-values", "assignments")
		case "reuse":
			profiles = append(profiles, "assignments", "reuse-results")
		case "locals":
			profiles = append(profiles, "assignments", "reuse-results", "word-locals")
		case "scopes":
			profiles = append(profiles, "assignments", "reuse-results", "word-locals", "word-locals-inline", "word-locals-scoped")
		case "scratch":
			profiles = append(profiles, "word-locals-scoped", "word-locals-scratch-expose", "word-locals-scratch-1")
		case "arithmetic":
			profiles = append(profiles, "word-locals-scratch-1", "word-add32-fused", "word-add32-lanes", "word-add32-carry", "word-rotate32")
		case "combined":
			profiles = append(profiles, "word-locals-scratch-1", "word-add32-lanes", "word-add32-carry", "word-rotate32", "word-lanes-rotate", "word-carry-rotate")
		case "offsets":
			profiles = append(profiles, "word-lanes-rotate", "word-carry-rotate", "word-lanes-offsets", "word-carry-offsets")
		case "privacy":
			profiles = append(profiles, "word-private-base", "word-private-expose", "word-private-inline", "word-private-expose-masks", "word-private-masks")
		case "scalar-batches", "scalar-arm64", "scalar-portable", "schedule", "pressure", "rotate", "columns", "columns-auto", "transpose", "batch-tree", "batch-partial", "batch-partial-boundary", "batch-three", "batch-parents", "batch-pair", "batch-pair-tail", "batch-remainder", "batch-remainder-default":
			schedules := map[string][]string{
				"scalar-batches":          {"packed-control", "scalar-calls", "scalar-local", "scalar-pair", "control-wago", "control-jsc", "auto-v8", "auto-wago", "auto-jsc"},
				"scalar-arm64":            {"control-wago", "arm-calls-wago", "arm-local-wago"},
				"scalar-portable":         {"packed-control", "portable-default", "portable-local"},
				"schedule":                {"stages", "quarters", "swizzle", "shift", "mixed"},
				"pressure":                {"scratch", "scratch4", "shift8", "shift16"},
				"rotate":                  {"shift8", "rotate-auto-0", "rotate-auto-1"},
				"transpose":               {"direct-shuffle", "load-lanes", "target-control", "exact-batch", "auto-batch"},
				"batch-tree":              {"target-control", "hand-tree", "auto-tree"},
				"batch-partial":           {"target-control", "hand-partial", "auto-partial"},
				"batch-partial-boundary":  {"target-control", "hand-partial", "auto-partial"},
				"batch-pair-tail":         {"target-control", "hand-pair", "tail-prefix", "tail-suffix"},
				"batch-pair":              {"target-control", "hand-pair", "pair-exact", "pair-packed", "auto-pair"},
				"batch-remainder-default": {"target-control", "hand-remainder", "remainder-auto"},
				"batch-remainder":         {"target-control", "hand-remainder", "remainder-scalar", "remainder-mixed"},
				"batch-parents":           {"target-control", "parent-pair", "parent-columns"},
				"batch-three":             {"target-control", "hand-three", "auto-three"},
				"columns":                 {"lane-loads", "message-shuffle", "stationary-b"},
				"columns-auto":            {"lane-loads", "tail-columns", "auto-control", "auto-columns", "auto-tail"},
			}
			profiles = append(profiles[:2], schedules[os.Args[4]]...)
			nativeSchedules = true
			scalarBatches = os.Args[4] == "scalar-batches" || os.Args[4] == "scalar-arm64" || os.Args[4] == "scalar-portable"
		default:
			panic(usage)
		}
	}
	for profile, name := range profiles {
		wasm, err := os.ReadFile(filepath.Join(os.Args[1], name+".wasm"))
		must(err)
		digest := fmt.Sprintf("%x", sha256.Sum256(wasm))
		var start uint64
		var options []wago.InstantiateOption
		allocates := (profile >= 3 && !nativeSchedules) ||
			(scalarBatches && profile >= 2)
		if allocates {
			imports := wago.NewImports()
			imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
				panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
			}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
			options = append(options, wago.WithImports(imports))
		} else {
			start = reserveMemory(wasm)
		}
		module, err := rt.Compile(wasm)
		must(err)
		instance, err := rt.Instantiate(context.Background(), module, options...)
		must(err)
		defer instance.Close()
		if allocates {
			ptr, err := instance.Invoke("__new", maxSize+32, 1)
			must(err)
			pin, err := instance.Invoke("__pin", ptr[0])
			must(err)
			start = pin[0]
		}
		if !instance.Write(uint32(start), input) {
			panic("cannot write input")
		}
		variants = append(variants, variant{name, digest, instance, start})
	}
	checks := []int{1024, 2048, 2049, 4095, 4096, 4097, 65536, maxSize}
	if scalarBatches {
		checks = append(checks, 5121, 6144, 7169, 8192)
	}
	tree := len(os.Args) == 5 && os.Args[4] == "batch-tree"
	boundary := len(os.Args) == 5 && os.Args[4] == "batch-partial-boundary"
	partial := boundary || len(os.Args) == 5 && os.Args[4] == "batch-partial"
	pair := len(os.Args) == 5 && os.Args[4] == "batch-pair"
	pairSizes := []int{1024, 1536, 2047, 2048, 2049, 3072, 4096, 5120, 6144, 65536, maxSize}
	if pair {
		checks = append(checks, pairSizes...)
	}
	pairTail := len(os.Args) == 5 && os.Args[4] == "batch-pair-tail"
	pairTailSizes := []int{1024, 1025, 1088, 1152, 1280, 1408, 1536, 1664, 1792, 1920, 1984, 2047, 2048, 2049, 3072, 4096, 65536, maxSize}
	if pairTail {
		checks = append(checks, pairTailSizes...)
		if order == "check" {
			for size := 1025; size < 2048; size++ {
				checks = append(checks, size)
			}
		}
	}
	three := len(os.Args) == 5 && os.Args[4] == "batch-three"
	threeSizes := []int{2048, 2049, 2560, 3072, 3073, 6145, 7168, 7169, 15360, 64512, 65536, maxSize}
	if three {
		checks = append(checks, threeSizes...)
		checks = append(checks, 2111, 2112, 2113, 6144, 6208, 6209, 10243, 1047552)
	}
	remainderDefault := len(os.Args) == 5 && os.Args[4] == "batch-remainder-default"
	remainder := len(os.Args) == 5 && os.Args[4] == "batch-remainder" || remainderDefault
	remainderSizes := []int{4096, 4097, 4608, 5119, 5120, 5121, 5632, 6144, 6145, 8193, 9216, 13312, 60416, 65536, maxSize}
	if remainderDefault {
		remainderSizes = append(remainderSizes, 66560, maxSize-3072)
	}
	if remainder {
		checks = append(checks, remainderSizes...)
	}
	parents := len(os.Args) == 5 && os.Args[4] == "batch-parents"
	parentSizes := []int{3072, 3073, 4095, 4096, 8191, 8192, 8193, 65536, maxSize}
	if parents {
		checks = append(checks, parentSizes...)
	}
	if tree {
		checks = append(checks, 8191, 8192, 8193, 12288, 16384, 20480, 24576, 28672, 32768, 65535, 65537, maxSize-4096)
	}
	if partial {
		checks = append(checks, 2047, 3071, 3072, 3073, 3135, 3136, 3137, 3584, 7169, 7232, 7679, 8191, 8192, 8193, 12287, 65535, maxSize-1)
	}
	for _, size := range checks {
		for _, v := range variants {
			v.run(size)
		}
		expected := variants[1].digest()
		if size == 1024 {
			expected = published1024
		}
		for _, v := range variants {
			if v.digest() != expected {
				panic(fmt.Sprintf("%s digest mismatch at %d bytes", v.name, size))
			}
		}
	}
	if order == "check" {
		fmt.Println("All Wago BLAKE3 digests matched.")
		return
	}
	if order == "reverse" {
		slices.Reverse(variants)
	}
	out := json.NewEncoder(os.Stdout)
	sizes := []int{65536, maxSize}
	if remainder {
		sizes = remainderSizes
	} else if pairTail {
		sizes = pairTailSizes
	} else if pair {
		sizes = pairSizes
	} else if three {
		sizes = threeSizes
	} else if boundary {
		sizes = []int{64, 1024, 2047, 2048, 2049, 3071, 3072, 3073, 4095, 4096, 8191, 8192, 65536, maxSize}
	} else if partial {
		sizes = []int{3073, 3584, 4095, 4096, 7679, 8191, 8192, 8193, 12287, 65535, maxSize - 1}
	} else if parents {
		sizes = parentSizes
	} else if tree {
		sizes = []int{4096, 8191, 8192, 8193, 12288, 16384, 20480, 65536, maxSize}
	} else if len(os.Args) == 5 && (os.Args[4] == "columns" || os.Args[4] == "columns-auto" || os.Args[4] == "transpose") {
		sizes = []int{64, 1024, 4096, 65536, maxSize}
		if os.Args[4] == "transpose" {
			sizes = slices.Insert(sizes, 2, 2048)
		}
	}
	for _, size := range sizes {
		roundBytes := 16 * 1024 * 1024
		if len(profiles) > 3 {
			roundBytes = 2 * 1024 * 1024
		}
		calls := min(8192, roundBytes/size)
		samples := make([][]int64, len(variants))
		for round := 0; round < 11; round++ {
			for i := range variants {
				index := (i + round) % len(variants)
				start := time.Now()
				for j := 0; j < calls; j++ {
					variants[index].run(size)
				}
				if round >= 2 {
					samples[index] = append(samples[index], time.Since(start).Nanoseconds())
				}
			}
		}
		for i, v := range variants {
			sorted := slices.Clone(samples[i])
			slices.Sort(sorted)
			must(out.Encode(map[string]any{"wagoRevision": revision, "order": order, "name": v.name,
				"size": size, "calls": calls, "sha256": v.hash, "arch": runtime.GOARCH, "go": runtime.Version(), "samplesNS": samples[i], "medianNS": sorted[4],
				"digest": v.digest()}))
		}
	}
}
