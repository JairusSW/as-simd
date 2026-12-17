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

	"github.com/wago-org/wago"
)

type variant struct {
	name, hash string
	instance   *wago.Instance
	args       [3]uint64
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func wideReference(kernel string, input, output []byte) {
	if kernel == "signedMaximum7" {
		for i := 0; i < len(output); i += 2 {
			best := int16(-32768)
			for j := 0; j <= 12; j += 2 {
				best = max(best, int16(binary.LittleEndian.Uint16(input[i+j:])))
			}
			binary.LittleEndian.PutUint16(output[i:], uint16(best))
		}
		return
	}
	for i := range output {
		if kernel == "minimum5" {
			best := input[i]
			for j := 1; j < 5; j++ {
				best = min(best, input[i+j])
			}
			output[i] = best
		} else {
			best := input[i]
			for j := 1; j < 7; j++ {
				best = max(best, input[i+j])
			}
			output[i] = best
		}
	}
}

func threeTapLaneReference(kernel string, input, output []byte) {
	switch kernel {
	case "pcm":
		sample := func(i int) int16 { return int16(binary.LittleEndian.Uint16(input[i:])) }
		for i := 0; i < len(output); i += 2 {
			binary.LittleEndian.PutUint16(output[i:], uint16(min(sample(i), sample(i+2), sample(i+4))))
		}
	case "depth":
		sample := func(i int) uint32 { return binary.LittleEndian.Uint32(input[i:]) }
		for i := 0; i < len(output); i += 4 {
			binary.LittleEndian.PutUint32(output[i:], max(sample(i), sample(i+4), sample(i+8)))
		}
	case "byte":
		for i := range output {
			output[i] = max(input[i], input[i+1], input[i+2])
		}
	default:
		panic("unknown three-tap lane kernel: " + kernel)
	}
}

func stridedReference(kernel string, input, output []byte) {
	switch kernel {
	case "stereoMin":
		sample := func(i int) int16 { return int16(binary.LittleEndian.Uint16(input[i:])) }
		for i := 0; i < len(output); i += 2 {
			binary.LittleEndian.PutUint16(output[i:], uint16(min(sample(i), sample(i+4), sample(i+8))))
		}
	case "stereoPeak":
		sample := func(i int) int32 { return int32(binary.LittleEndian.Uint32(input[i:])) }
		for i := 0; i < len(output); i += 4 {
			binary.LittleEndian.PutUint32(output[i:], uint32(max(sample(i), sample(i+8), sample(i+16))))
		}
	case "rgbDilate":
		for i := range output {
			output[i] = max(input[i], input[i+3], input[i+6])
		}
	case "rgbaErode":
		for i := range output {
			output[i] = min(input[i], input[i+4], input[i+8])
		}
	case "rgbaDilate5":
		for i := range output {
			output[i] = max(input[i], input[i+4], input[i+8], input[i+12], input[i+16])
		}
	default:
		panic("unknown interleaved window kernel: " + kernel)
	}
}

func rowReference(kernel string, width int, input, output []byte) {
	const pitch = 256
	if kernel == "signedPeak3x3" || kernel == "signedPeak5x5" {
		for i := 0; i < len(output); i += 2 {
			best := int16(-32768)
			for row := 0; row < width; row++ {
				for col := 0; col < width; col++ {
					best = max(best, int16(binary.LittleEndian.Uint16(input[i+row*pitch+2*col:])))
				}
			}
			binary.LittleEndian.PutUint16(output[i:], uint16(best))
		}
		return
	}
	for i := range output {
		best := input[i]
		for row := 0; row < width; row++ {
			for col := 0; col < width; col++ {
				value := input[i+row*pitch+col]
				if kernel == "dilate3x3" || kernel == "dilate5x5" {
					best = max(best, value)
				} else {
					best = min(best, value)
				}
			}
		}
		output[i] = best
	}
}

func gradientReference(kernel string, rowCount int, input, output []byte) {
	const pitch = 256
	laneBytes, step, taps := 1, 1, 3
	switch kernel {
	case "gradient16":
		laneBytes, step = 2, 2
	case "gradient32":
		laneBytes, step = 4, 4
	case "gradientGray9":
		taps = 9
	case "gradientSigned7":
		laneBytes, step, taps = 2, 2, 7
	case "gradientDepth5":
		laneBytes, step, taps = 4, 4, 5
	case "gradientRGBA5":
		step, taps = 4, 5
	case "gradientGray5x5":
		rowCount, taps = 5, 5
	case "gradientSigned7x3":
		laneBytes, step, taps = 2, 2, 7
	case "gradientDepth5x3":
		laneBytes, step, taps = 4, 4, 5
	case "gradientRGBA5x3":
		step, taps = 4, 5
	}
	load := func(index int) int64 {
		switch laneBytes {
		case 2:
			value := binary.LittleEndian.Uint16(input[index:])
			if kernel == "gradientSigned7" || kernel == "gradientSigned7x3" {
				return int64(int16(value))
			}
			return int64(value)
		case 4:
			return int64(binary.LittleEndian.Uint32(input[index:]))
		default:
			return int64(input[index])
		}
	}
	for i := 0; i < len(output); i += laneBytes {
		low, high := load(i), load(i)
		for row := 0; row < rowCount; row++ {
			for col := 0; col < taps; col++ {
				value := load(i + row*pitch + col*step)
				low = min(low, value)
				high = max(high, value)
			}
		}
		switch laneBytes {
		case 2:
			binary.LittleEndian.PutUint16(output[i:], uint16(high-low))
		case 4:
			binary.LittleEndian.PutUint32(output[i:], uint32(high-low))
		default:
			output[i] = byte(high - low)
		}
	}
}

func main() {
	if len(os.Args) < 5 || (os.Args[3] != "forward" && os.Args[3] != "reverse" && os.Args[3] != "check") {
		panic("usage: byte-windows-wago WASM_DIR PAYLOAD forward|reverse|check WAGO_REVISION [PROFILE...]")
	}
	order, revision := os.Args[3], os.Args[4]
	length := 65536
	if size := os.Getenv("AS_SIMD_WINDOW_BYTES"); size != "" {
		value, err := strconv.Atoi(size)
		must(err)
		if value < 16 || value > 16*1024*1024 || value%16 != 0 {
			panic("use a 16-byte multiple up to 16 MiB")
		}
		length = value
	}
	roundBytes := 16777216
	if requested := os.Getenv("AS_SIMD_WINDOW_ROUND_BYTES"); requested != "" {
		value, err := strconv.Atoi(requested)
		must(err)
		if value < length || value > 1073741824 {
			panic("round byte count must cover the input and fit in 1 GiB")
		}
		roundBytes = value
	}
	calls := min(roundBytes/length, 32768)
	profiles := []string{"native", "control", "extrema", "direct", "window", "hand"}
	if len(os.Args) > 5 {
		profiles = os.Args[5:]
	}
	payload, err := os.ReadFile(os.Args[2])
	must(err)
	if len(payload) == 0 {
		panic("empty payload")
	}
	windowSuite := os.Getenv("AS_SIMD_WINDOW_SUITE")
	wideGradient := windowSuite == "rows-gradient-horizontal-wide"
	rectangularGradient := windowSuite == "rows-gradient-rectangular" || windowSuite == "rows-gradient-rectangular-words"
	horizontalGradient := windowSuite == "rows-gradient-horizontal" || wideGradient
	gradient := windowSuite == "rows-gradient" || horizontalGradient || rectangularGradient
	rows := windowSuite == "rows" || windowSuite == "rows-wide" || windowSuite == "rows-gradient"
	rowWidth := 3
	if windowSuite == "rows-wide" {
		rowWidth = 5
	}
	if rows && length < (rowWidth-1)*256 {
		panic("row-window measurements require enough input for the row halo")
	}
	phase := -1
	if raw := os.Getenv("AS_SIMD_BUFFER_PHASE"); raw != "" {
		var err error
		phase, err = strconv.Atoi(raw)
		must(err)
		if phase < 0 || phase >= 64 {
			panic("buffer phase must be between 0 and 63")
		}
	}
	input := make([]byte, 2*length+16)
	for i := range input {
		input[i] = payload[i%len(payload)]
	}

	rt := wago.NewRuntime()
	defer rt.Close()
	var variants []variant
	for _, name := range profiles {
		wasm, err := os.ReadFile(filepath.Join(os.Args[1], name+".wasm"))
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
		size := 5 * length
		if phase >= 0 {
			size += 63
		}
		ptr, err := instance.Invoke("__new", uint64(size), 1)
		must(err)
		pin, err := instance.Invoke("__pin", ptr[0])
		must(err)
		base := pin[0]
		if phase >= 0 {
			base += (uint64(phase) - base) & 63
		}
		if !instance.Write(uint32(base), input) {
			panic("cannot write input")
		}
		variants = append(variants, variant{
			name, fmt.Sprintf("%x", sha256.Sum256(wasm)), instance,
			[3]uint64{base + 3*uint64(length), base, uint64(length / 16)},
		})
	}
	if order == "reverse" {
		slices.Reverse(variants)
	}
	out := json.NewEncoder(os.Stdout)
	wide := windowSuite == "wide"
	laneWindows := windowSuite == "three-tap-lanes"
	stridedWindows := windowSuite == "strided"
	kernels := []string{"maximum", "minimum", "parity"}
	if laneWindows {
		kernels = []string{"byte", "pcm", "depth"}
	}
	if stridedWindows {
		kernels = []string{"rgbDilate", "rgbaErode", "stereoMin", "stereoPeak", "rgbaDilate5"}
	}
	if windowSuite == "binary-morphology" {
		kernels = []string{"dilateMask", "erodeMask"}
	}
	if wide {
		kernels = []string{"minimum5", "maximum7", "signedMaximum7"}
	}
	if rows {
		kernels = []string{
			fmt.Sprintf("dilate%dx%d", rowWidth, rowWidth),
			fmt.Sprintf("erode%dx%d", rowWidth, rowWidth),
			fmt.Sprintf("signedPeak%dx%d", rowWidth, rowWidth),
		}
	}
	if gradient {
		kernels = []string{"gradient8", "gradient16", "gradient32"}
	}
	if wideGradient {
		kernels = []string{"gradientGray9", "gradientSigned7", "gradientDepth5", "gradientRGBA5"}
	}
	if rectangularGradient {
		kernels = []string{"gradientGray5x5", "gradientSigned7x3", "gradientDepth5x3", "gradientRGBA5x3"}
	}
	for _, kernel := range kernels {
		expected := make([]byte, length)
		if gradient {
			rowCount := 3
			if horizontalGradient {
				rowCount = 1
			}
			gradientReference(kernel, rowCount, input, expected)
		} else if rows {
			rowReference(kernel, rowWidth, input, expected)
		} else if wide {
			wideReference(kernel, input, expected)
		} else if laneWindows {
			threeTapLaneReference(kernel, input, expected)
		} else if stridedWindows {
			stridedReference(kernel, input, expected)
		} else {
			for i := range expected {
				a, b, c := input[i], input[i+1], input[i+2]
				switch kernel {
				case "maximum":
					expected[i] = max(a, b, c)
				case "minimum":
					expected[i] = min(a, b, c)
				case "parity":
					expected[i] = a ^ b ^ c
				case "dilateMask":
					if max(a, b, c) > 63 {
						expected[i] = 255
					}
				case "erodeMask":
					if min(a, b, c) > 191 {
						expected[i] = 255
					}
				}
			}
		}
		for _, v := range variants {
			_, err := v.instance.Invoke(kernel, v.args[:]...)
			must(err)
			got, ok := v.instance.Read(uint32(v.args[0]), uint32(length))
			if !ok || !bytes.Equal(got, expected) {
				panic(v.name + ": incorrect " + kernel)
			}
		}
		if order == "check" {
			continue
		}
		samples := make([][]int64, len(variants))
		for round := 0; round < 11; round++ {
			for i := range variants {
				index := (i + round) % len(variants)
				v := variants[index]
				start := time.Now()
				for j := 0; j < calls; j++ {
					_, err := v.instance.Invoke(kernel, v.args[:]...)
					must(err)
				}
				if round >= 2 {
					samples[index] = append(samples[index], time.Since(start).Nanoseconds())
				}
			}
		}
		for i, v := range variants {
			sorted := slices.Clone(samples[i])
			slices.Sort(sorted)
			receipt := map[string]any{
				"kernel": kernel, "name": v.name, "size": length, "calls": calls,
				"samplesNS": samples[i], "medianNS": sorted[4], "sha256": v.hash,
				"wagoRevision": revision, "order": order, "arch": runtime.GOARCH, "go": runtime.Version(),
				"inputSha256": fmt.Sprintf("%x", sha256.Sum256(payload)),
			}
			if phase >= 0 {
				receipt["bufferPhase"] = phase
			}
			must(out.Encode(receipt))
		}
	}
	if order == "check" {
		fmt.Println("All Wago byte windows matched the independent oracle.")
	}
}
