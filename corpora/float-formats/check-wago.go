package main

import (
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"math"
	"os"

	"github.com/wago-org/wago"
)

type conversion struct {
	Method          string
	Args            []uint64
	Input, Expected []byte
	Scales          []byte
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func main() {
	if len(os.Args) < 3 {
		panic("usage: check-float-wago VECTORS WASM...")
	}
	raw, err := os.ReadFile(os.Args[1])
	must(err)
	var vectors []conversion
	must(json.Unmarshal(raw, &vectors))
	if len(vectors) == 0 {
		panic("conversion fixture is empty")
	}
	rt := wago.NewRuntime()
	defer rt.Close()
	for _, path := range os.Args[2:] {
		checkModule(rt, path, vectors)
		fmt.Printf("%s matched %d fixture cases, 256 FP4 products, and strict IEEE/MX cases on Wago\n", path, len(vectors))
	}
}

func checkModule(rt *wago.Runtime, path string, vectors []conversion) {
	wasm, err := os.ReadFile(path)
	must(err)
	module, err := rt.Compile(wasm)
	must(err)
	imports := wago.NewImports()
	imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
		panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
	}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
	instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
	must(err)
	defer instance.Close()
	var inputSize, outputSize, scaleSize int
	for _, vector := range vectors {
		inputSize = max(inputSize, len(vector.Input))
		outputSize = max(outputSize, len(vector.Expected))
		scaleSize = max(scaleSize, len(vector.Scales))
	}
	base, err := instance.Invoke("__new", uint64(inputSize+outputSize+scaleSize+1024), 1)
	must(err)
	_, err = instance.Invoke("__pin", base[0])
	must(err)
	src := base[0] + 1
	dst := src + uint64(inputSize) + 2
	scales := dst + uint64(outputSize) + 1
	for i, vector := range vectors {
		writeMemory(instance, src, vector.Input)
		switch vector.Method {
		case "addF32", "mulF32", "addF64", "mulF64", "checkDotF32", "checkDotF64":
			checkArithmeticFixture(instance, path, i, src, dst, vector)
			continue
		}
		if vector.Method == "dotMX" {
			args := []uint64{src + vector.Args[0], src + vector.Args[1], src + vector.Args[2], src + vector.Args[3]}
			result, err := instance.Invoke(vector.Method, append(args, vector.Args[4:]...)...)
			must(err)
			got := math.Float32frombits(uint32(result[0]))
			want := math.Float32frombits(binary.LittleEndian.Uint32(vector.Expected))
			checkFloat(path, fmt.Sprintf("dotMX %v case %d", vector.Args[4:], i), float64(got), float64(want))
			continue
		}
		args := []uint64{dst, src}
		if vector.Method == "decodeMX" {
			writeMemory(instance, scales, vector.Scales)
			args = append(args, scales)
		} else if len(vector.Scales) > 0 {
			args = []uint64{dst, scales, src}
		}
		args = append(args, vector.Args...)
		_, err = instance.Invoke("__setArgumentsLength", uint64(len(args)))
		must(err)
		_, err = instance.Invoke(vector.Method, args...)
		must(err)
		actual := readMemory(instance, dst, len(vector.Expected))
		if vector.Method == "decodeMX" {
			// MX specifies the NaN result class. Wasm allows different payloads
			// when the widened element goes through floating-point arithmetic.
			for offset := 0; offset < len(actual); offset += 4 {
				got := binary.LittleEndian.Uint32(actual[offset:])
				want := binary.LittleEndian.Uint32(vector.Expected[offset:])
				if got != want {
					checkFloat(path, fmt.Sprintf("decodeMX %v case %d lane %d", vector.Args, i, offset/4),
						float64(math.Float32frombits(got)), float64(math.Float32frombits(want)))
				}
			}
		} else {
			for offset, want := range vector.Expected {
				if got := actual[offset]; got != want {
					panic(fmt.Sprintf("%s case %d %s %v byte %d: got %#02x, want %#02x",
						path, i, vector.Method, vector.Args, offset, got, want))
				}
			}
		}
		if len(vector.Scales) > 0 {
			actual := readMemory(instance, scales, len(vector.Scales))
			if !bytes.Equal(actual, vector.Scales) {
				panic(fmt.Sprintf("%s case %d %s %v scale bytes: got %x, want %x",
					path, i, vector.Method, vector.Args, actual, vector.Scales))
			}
		}
	}
	checkFP4(instance, path, src, dst)
	checkIEEE(instance, path, src, dst, dst+256)
	checkMX(instance, path, src, dst, dst+256)
}

func checkArithmeticFixture(instance *wago.Instance, path string, index int, src, dst uint64, vector conversion) {
	width := 4
	sign, infinity, nan := uint64(0x80000000), uint64(0x7f800000), uint64(0x7fc00000)
	read := func(bits []byte) uint64 { return uint64(binary.LittleEndian.Uint32(bits)) }
	if vector.Method == "addF64" || vector.Method == "mulF64" || vector.Method == "checkDotF64" {
		width = 8
		sign, infinity, nan = 0x8000000000000000, 0x7ff0000000000000, 0x7ff8000000000000
		read = binary.LittleEndian.Uint64
	}
	count := vector.Args[0]
	size := int(count) * width
	_, err := instance.Invoke(vector.Method, dst, src, src+uint64(size), count)
	must(err)
	actual := readMemory(instance, dst, len(vector.Expected))
	nonCanonicalNaN := func(bits uint64) bool {
		magnitude := bits &^ sign
		return magnitude > infinity && magnitude != nan
	}
	dot := vector.Method == "checkDotF32" || vector.Method == "checkDotF64"
	for offset := 0; offset < len(actual); offset += width {
		got, want := read(actual[offset:]), read(vector.Expected[offset:])
		if got == want {
			continue
		}
		if want == nan {
			magnitude := got &^ sign
			if magnitude == nan {
				continue
			}
			if magnitude > nan {
				first, end := offset, offset+width
				if dot {
					first, end = 0, size
				}
				hasPayload := false
				for lane := first; lane < end; lane += width {
					left, right := read(vector.Input[lane:]), read(vector.Input[size+lane:])
					hasPayload = hasPayload || nonCanonicalNaN(left) || nonCanonicalNaN(right)
				}
				if hasPayload {
					continue
				}
			}
		}
		panic(fmt.Sprintf("%s %s case %d lane %d: got %#x, want %#x", path, vector.Method, index, offset/width, got, want))
	}
}

func checkIEEE(instance *wago.Instance, path string, a, b, dst uint64) {
	for _, width := range []int{32, 64} {
		lanes := 128 / width
		count := 2 * lanes
		bytes := width / 8
		toBits := math.Float64bits
		fromBits := math.Float64frombits
		writeBits := binary.LittleEndian.PutUint64
		readBits := binary.LittleEndian.Uint64
		epsilon, least := 0x1p-52, math.SmallestNonzeroFloat64
		minNormal, topBinade := 0x1p-1022, 0x1p1023
		if width == 32 {
			toBits = func(v float64) uint64 { return uint64(math.Float32bits(float32(v))) }
			fromBits = func(v uint64) float64 { return float64(math.Float32frombits(uint32(v))) }
			writeBits = func(dst []byte, bits uint64) { binary.LittleEndian.PutUint32(dst, uint32(bits)) }
			readBits = func(src []byte) uint64 { return uint64(binary.LittleEndian.Uint32(src)) }
			epsilon, least = 0x1p-23, math.SmallestNonzeroFloat32
			minNormal, topBinade = 0x1p-126, 0x1p127
		}
		maxFinite := topBinade * (2 - epsilon)
		overflowHalfGap := topBinade * (epsilon / 2)
		put := func(addr uint64, values []float64) {
			input := make([]byte, bytes*len(values))
			for i, value := range values {
				writeBits(input[i*bytes:], toBits(value))
			}
			writeMemory(instance, addr, input)
		}
		for _, tc := range []struct {
			op                string
			left, right, want float64
		}{
			{"add", 1, epsilon / 2, 1},
			{"add", 1 + epsilon, epsilon / 2, 1 + 2*epsilon},
			{"add", least, least, 2 * least},
			{"add", math.Copysign(0, -1), math.Copysign(0, -1), math.Copysign(0, -1)},
			{"add", math.Inf(1), math.Inf(-1), math.NaN()},
			{"add", maxFinite, overflowHalfGap / 2, maxFinite},
			{"add", maxFinite, overflowHalfGap, math.Inf(1)},
			{"add", -maxFinite, -overflowHalfGap, math.Inf(-1)},
			{"mul", least, 0.5, 0},
			{"mul", -least, 0.5, math.Copysign(0, -1)},
			{"mul", least * 3, 0.5, least * 2},
			{"mul", 0, math.Inf(1), math.NaN()},
			{"mul", minNormal, 1 - epsilon, minNormal - least},
			{"mul", minNormal, 1 - epsilon/2, minNormal},
			{"mul", -minNormal, 1 - epsilon/2, -minNormal},
		} {
			left, right := make([]float64, lanes+1), make([]float64, lanes+1)
			for i := range left {
				left[i], right[i] = tc.left, tc.right
			}
			put(a, left)
			put(b, right)
			name := fmt.Sprintf("%sF%d", tc.op, width)
			_, err := instance.Invoke(name, dst, a, b, uint64(lanes+1))
			must(err)
			raw := readMemory(instance, dst, (lanes+1)*bytes)
			for i := range left {
				checkFloat(path, name, fromBits(readBits(raw[i*bytes:])), tc.want)
			}
		}

		// A fused multiply-add preserves the small residual in the second
		// product. Rounding the product before adding yields exactly +0.
		left, right := make([]float64, count), make([]float64, count)
		left[0], right[0] = -1, 1
		left[lanes], right[lanes] = 1+epsilon, 1-epsilon
		put(a, left)
		put(b, right)
		name := fmt.Sprintf("dotF%d", width)
		for _, n := range []int{lanes + 1, count} {
			result, err := instance.Invoke(name, a, b, uint64(n))
			must(err)
			checkFloat(path, name, fromBits(result[0]), 0)
		}
		// A sequential reduction would lose the one before cancellation.
		left[0], left[1], left[lanes] = 4/epsilon, 1, -4/epsilon
		right[0], right[1], right[lanes] = 1, 1, 1
		put(a, left)
		put(b, right)
		result, err := instance.Invoke(name, a, b, uint64(count))
		must(err)
		checkFloat(path, name, fromBits(result[0]), 1)
	}
}

func checkMX(instance *wago.Instance, path string, src, packed, dst uint64) {
	scales := packed + 128
	// MX 1.1 §6.3 with exponent adjustment zero and an E2M1 maximum of 4.
	// ±0.25 tie to signed zero; ±0.75 tie to ±1; 1.75 ties to 2.
	input := make([]byte, 128)
	for i, value := range []float32{0.25, -0.25, 0.75, -0.75, 1.75, 4} {
		binary.LittleEndian.PutUint32(input[4*i:], math.Float32bits(value))
	}
	writeMemory(instance, src, input)
	_, err := instance.Invoke("encodeMX", packed, scales, src, 1, 0)
	must(err)
	if scale := readMemory(instance, scales, 1)[0]; scale != 127 {
		panic(fmt.Sprintf("%s MXFP4 unit scale: got %#x, want 0x7f", path, scale))
	}
	encoded := readMemory(instance, packed, 16)
	for i, want := range [16]byte{0x80, 0xa2, 0x64} {
		if got := encoded[i]; got != want {
			panic(fmt.Sprintf("%s MXFP4 byte %d: got %#x, want %#x", path, i, got, want))
		}
	}
	for _, exceptional := range []uint32{0x7f800001, 0xff800000} {
		binary.LittleEndian.PutUint32(input[124:], exceptional)
		writeMemory(instance, src, input)
		_, err := instance.Invoke("encodeMX", packed, scales, src, 1, 0)
		must(err)
		if got := readMemory(instance, scales, 1)[0]; got != 255 {
			panic(fmt.Sprintf("%s MXFP4 non-finite input %#x: got scale %#x, want 0xff", path, exceptional, got))
		}
	}
	// E2M1 raises the scale at the exponent carry tie. E4M3 retains the
	// original scale at the tie between 1.75 and the reserved 1.875.
	for _, tc := range []struct {
		format, bits uint32
		scale, code  byte
	}{
		{0, math.Float32bits(7) - 1, 127, 7},
		{0, math.Float32bits(7), 128, 6},
		{3, math.Float32bits(464), 127, 126},
		{3, math.Float32bits(464) + 1, 128, 119},
	} {
		clear(input)
		binary.LittleEndian.PutUint32(input, tc.bits)
		writeMemory(instance, src, input)
		_, err := instance.Invoke("encodeMXAdjusted", packed, scales, src, 1, uint64(tc.format))
		must(err)
		scale, code := readMemory(instance, scales, 1)[0], readMemory(instance, packed, 1)[0]
		if scale != tc.scale || code != tc.code {
			panic(fmt.Sprintf("%s adjusted MX format %d input %#x: got scale %d code %d, want %d %d",
				path, tc.format, tc.bits, scale, code, tc.scale, tc.code))
		}
	}
	// UE8M0 code zero scales by 2^-127. Element 0.5 becomes a binary32
	// subnormal; the sign bit of -0 survives. Code 255 makes every lane NaN.
	block := [16]byte{0x81}
	writeMemory(instance, packed, block[:])
	for _, scale := range []byte{0, 255} {
		writeMemory(instance, scales, []byte{scale})
		_, err := instance.Invoke("decodeMX", dst, packed, scales, 1, 0)
		must(err)
		raw := readMemory(instance, dst, 128)
		for lane := 0; lane < 32; lane++ {
			want := math.NaN()
			if scale == 0 {
				want = 0
				switch lane {
				case 0:
					want = 0x1p-128
				case 1:
					want = math.Copysign(0, -1)
				}
			}
			got := math.Float32frombits(binary.LittleEndian.Uint32(raw[4*lane:]))
			checkFloat(path, "decodeMX", float64(got), want)
		}
	}

	// Both blocks exceed binary32 range after scaling. Their sum is +0
	// when the scale product and block reduction retain binary64 range.
	left, right := make([]byte, 32), make([]byte, 32)
	for i := range left {
		left[i], right[i] = 0x22, 0x22
		if i >= 16 {
			right[i] = 0xaa
		}
	}
	writeMemory(instance, packed, left)
	writeMemory(instance, src, right)
	writeMemory(instance, scales, []byte{254, 254, 254, 254})
	result, err := instance.Invoke("dotMX", packed, scales, src, scales+2, 2, 0, 0)
	must(err)
	checkFloat(path, "dotMX", float64(math.Float32frombits(uint32(result[0]))), 0)
}

func writeMemory(instance *wago.Instance, addr uint64, input []byte) {
	if !instance.Write(uint32(addr), input) {
		panic("cannot write input")
	}
}

func readMemory(instance *wago.Instance, addr uint64, count int) []byte {
	output, ok := instance.Read(uint32(addr), uint32(count))
	if !ok {
		panic("cannot read output")
	}
	return output
}

func checkFloat(path, op string, got, want float64) {
	if math.Float64bits(got) == math.Float64bits(want) || math.IsNaN(want) && math.IsNaN(got) {
		return
	}
	panic(fmt.Sprintf("%s %s: got %g (%#016x), want %g (%#016x)",
		path, op, got, math.Float64bits(got), want, math.Float64bits(want)))
}

func checkFP4(instance *wago.Instance, path string, a, b uint64) {
	// Twice each E2M1 value, indexed by its interchange code.
	values := [...]int{0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12}
	const count = 65
	var lhs, rhs [(count + 1) / 2]byte
	for x, left := range values {
		for i := range lhs {
			lhs[i] = byte(x | x<<4)
		}
		if !instance.Write(uint32(a), lhs[:]) {
			panic("cannot write left FP4 operand")
		}
		for y, right := range values {
			for i := range rhs {
				rhs[i] = byte(y | y<<4)
			}
			if !instance.Write(uint32(b), rhs[:]) {
				panic("cannot write right FP4 operand")
			}
			result, err := instance.Invoke("dotFP4", a, b, count)
			must(err)
			expected := float32(count*left*right) * 0.25
			if actual := uint32(result[0]); actual != math.Float32bits(expected) {
				panic(fmt.Sprintf("%s FP4 codes %#x and %#x: got %g, want %g",
					path, x, y, math.Float32frombits(actual), expected))
			}
		}
	}
	// Each run covers a full SIMD accumulator flush. Replacing the first
	// +36 product by +0.25 and the first -36 product by zero leaves +0.25.
	const run = 262144 * 32
	const packedBytes = run / 2
	large, err := instance.Invoke("__new", 4*packedBytes, 1)
	must(err)
	base := large[0]
	lhsRun := bytes.Repeat([]byte{0x77}, packedBytes)
	lhsRun[0] = 0x71
	writeMemory(instance, base, lhsRun)
	writeMemory(instance, base+packedBytes, lhsRun)
	writeMemory(instance, base+2*packedBytes, lhsRun)
	rhsRun := bytes.Repeat([]byte{0xff}, packedBytes)
	rhsRun[0] = 0xf0
	writeMemory(instance, base+3*packedBytes, rhsRun)
	result, err := instance.Invoke("dotFP4", base, base+2*packedBytes, 2*run)
	must(err)
	checkFloat(path, "FP4 cancellation across accumulator flushes", float64(math.Float32frombits(uint32(result[0]))), 0.25)
}
