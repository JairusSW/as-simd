package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/wago-org/wago"
)

var configureWideRuntime func(*wago.Runtime)
var verifyWideStreams func(string, []variant)

type variant struct {
	name, hash string
	instance   *wago.Instance
	args       [4]uint64
}

func must(err error) {
	if err != nil {
		panic(err)
	}
}

func checkPrefixBounds(kernel string, variants []variant) {
	var initial [256]byte
	for i := range initial {
		initial[i] = byte(i*29 + (i >> 3))
	}
	cases := [][3]uint64{
		{17, 21, 8}, {21, 17, 8}, {17, 17, 8}, {224, 1, 2}, {1, 224, 2}, {256, 256, 0},
		{225, 1, 2}, {1, 225, 2}, {241, 1, 1}, {249, 1, 1}, {1, 249, 1},
	}
	for _, c := range cases {
		var expected []byte
		end := max(c[0], c[1]) + c[2]*16
		wantTrap := end > uint64(len(initial))
		for _, v := range variants {
			// The boxed control can allocate and grow memory. Its output
			// is checked in the pinned managed allocation instead.
			if v.name == "control" {
				continue
			}
			memory, err := v.instance.ExportedMemory("memory")
			must(err)
			base := uint64(len(memory.UnsafeBytes()) - len(initial))
			if !v.instance.Write(uint32(base), initial[:]) {
				panic("cannot initialize the prefix boundary fixture")
			}
			_, err = v.instance.Invoke(kernel, base+c[0], base+c[1], c[2])
			if err != nil {
				var trap *wago.TrapError
				if !errors.As(err, &trap) || trap.Code != wago.TrapLinMemOutOfBounds {
					panic(fmt.Errorf("%s %s %v: %w", v.name, kernel, c, err))
				}
			}
			if wantTrap != (err != nil) {
				panic(fmt.Errorf("%s %s %v: expected memory trap %t, got %v", v.name, kernel, c, wantTrap, err))
			}
			got, ok := v.instance.Read(uint32(base), uint32(len(initial)))
			if !ok {
				panic("cannot read the prefix boundary fixture")
			}
			if v.name == "plain" {
				expected = got
			} else if !bytes.Equal(got, expected) {
				panic(fmt.Errorf("%s %s %v: different prefix bytes", v.name, kernel, c))
			}
		}
	}
}

func validSurrogateRecord(record []byte) bool {
	for lane := 0; lane < len(record); lane += 4 {
		high := binary.LittleEndian.Uint16(record[lane:])
		low := binary.LittleEndian.Uint16(record[lane+2:])
		if high < 0xd800 || high > 0xdbff || low < 0xdc00 || low > 0xdfff {
			return false
		}
	}
	return true
}

func main() {
	if len(os.Args) < 5 || len(os.Args) > 6 || (os.Args[3] != "forward" && os.Args[3] != "reverse" && os.Args[3] != "check") {
		panic("usage: stream-order-wago WASM_DIR PAYLOAD forward|reverse|check WAGO_REVISION [SUITE]")
	}
	order, revision := os.Args[3], os.Args[4]
	wordResiduals := len(os.Args) == 6 && (os.Args[5] == "word-residuals" || os.Args[5] == "word-residuals-select")
	wordPredicateMaps := len(os.Args) == 6 && (strings.HasPrefix(os.Args[5], "word-predicate-maps") || strings.HasPrefix(os.Args[5], "word-positive-deltas") || os.Args[5] == "channel-bias" || os.Args[5] == "channel-threshold" || os.Args[5] == "channel-label")
	overlapStreams := len(os.Args) == 6 && (os.Args[5] == "overlap-streams" || os.Args[5] == "repeat-copy")
	pcmStreams := len(os.Args) == 6 && os.Args[5] == "pcm-x64"
	uniformMasks := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "uniform-mask-")
	maskedRuntime := len(os.Args) == 6 && (os.Args[5] == "masked-mixer-runtime" || os.Args[5] == "masked-mixer-runtime-all")
	selectedMaskTests := len(os.Args) == 6 &&
		(os.Args[5] == "selected-mask-tests" || os.Args[5] == "selected-mask-tests-swar" || os.Args[5] == "selected-mask-predicates")
	vectorConcat := len(os.Args) == 6 && os.Args[5] == "vector-concat"
	wordByteDots := len(os.Args) == 6 && os.Args[5] == "word-byte-dots"
	baseByteDots := wordByteDots || len(os.Args) == 6 && os.Args[5] == "base-byte-dots"
	threeInputMaps := maskedRuntime || uniformMasks || baseByteDots || len(os.Args) == 6 &&
		(os.Args[5] == "pointwise-xor" || os.Args[5] == "pointwise-logic")
	maskedMixer := maskedRuntime || len(os.Args) == 6 && (os.Args[5] == "masked-mixer" || os.Args[5] == "masked-mixer-constant")
	raster := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "raster-")
	genericLanes := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "generic-")
	horizontalExtrema := len(os.Args) == 6 && (os.Args[5] == "horizontal-extrema" || os.Args[5] == "horizontal-extrema-swar")
	fourInputLogic := len(os.Args) == 6 && os.Args[5] == "four-input-logic"
	stencilRows := len(os.Args) == 6 && (os.Args[5] == "morphology-stencil-rows" || os.Args[5] == "morphology-stencil-rows-index")
	boxSums := len(os.Args) == 6 && (os.Args[5] == "box-sums" || os.Args[5] == "wide-box-sums" || os.Args[5] == "weighted-box-sums" || os.Args[5] == "separable-box-sums" || os.Args[5] == "portable-box-sums" || os.Args[5] == "grouped-box-sums" || os.Args[5] == "portable-grouped-box-sums")
	floatGates := len(os.Args) == 6 && (os.Args[5] == "sqrt-gates" || os.Args[5] == "div-gates" || os.Args[5] == "affine-gates" || os.Args[5] == "float-ranges" || os.Args[5] == "round-gates" || os.Args[5] == "dynamic-round-gates" || os.Args[5] == "int-float-gates" || os.Args[5] == "int-float-pairs" || os.Args[5] == "extended-narrow-masks" || os.Args[5] == "captured-shifts" || os.Args[5] == "packed-limits" || os.Args[5] == "native-float-pairs" || os.Args[5] == "lane-intervals")
	fourMaskInputs := stencilRows || boxSums || fourInputLogic || len(os.Args) == 6 && os.Args[5] == "equal-wide-words"
	equalInputMaps := len(os.Args) == 6 && (os.Args[5] == "equal-wide-words" || os.Args[5] == "equal-input-maps" || os.Args[5] == "equal-bitwise-maps" || os.Args[5] == "equal-mask-trees")
	structuralMask := len(os.Args) == 6 && os.Args[5] == "structural-mask"
	sparseWordSets := len(os.Args) == 6 && os.Args[5] == "rotated-byte-counts"
	inputAlias := os.Getenv("AS_SIMD_INPUT_ALIAS")
	if inputAlias != "" && (!equalInputMaps || inputAlias != "equal") {
		panic("AS_SIMD_INPUT_ALIAS=equal requires an equal-input suite")
	}
	phase := -1
	if text, ok := os.LookupEnv("AS_SIMD_BUFFER_PHASE"); ok {
		value, err := strconv.Atoi(text)
		if err != nil || value < 0 || value > 63 || strconv.Itoa(value) != text {
			panic("AS_SIMD_BUFFER_PHASE must be an integer from 0 through 63")
		}
		phase = value
	}
	skew := -1
	if text, ok := os.LookupEnv("AS_SIMD_OUTPUT_SKEW"); ok {
		value, err := strconv.Atoi(text)
		if err != nil || value < 0 || value > 15 || strconv.Itoa(value) != text ||
			phase < 0 || !(pcmStreams || len(os.Args) == 6 && (os.Args[5] == "alignment-anchor" || os.Args[5] == "current-cohort")) {
			panic("AS_SIMD_OUTPUT_SKEW requires a buffer phase and the alignment-anchor, pcm-x64, or current-cohort suite")
		}
		skew = value
	}
	length := 65536
	profiles := []string{"native", "x64-wago-0", "x64-wago-4", "x64-wago-8"}
	byteThreshold := -1
	kernels := []string{"pcmMix", "pcmResidual", "lumaBlend", "morphologyHorizontalMax",
		"bitmapDifference", "raidParity", "lumaBrightness", "pcmMagnitude", "packedByteSwap",
		"vectorGain", "vectorBias", "complexConjugate", "thresholdImage"}
	scalar := []string{}
	widthSweep := false
	rangeShifts := len(os.Args) == 6 && os.Args[5] == "range-shifts"
	widenedMix := len(os.Args) == 6 && (os.Args[5] == "word-widened-mix" || os.Args[5] == "cross-sign-saturation" || os.Args[5] == "unsigned-clamps" || os.Args[5] == "portable-saturation")
	widenedCoefficients := len(os.Args) == 6 && os.Args[5] == "widened-coefficients"
	quarterSwar := len(os.Args) == 6 && (os.Args[5] == "quarter-swar" || os.Args[5] == "quarter-pipeline" || os.Args[5] == "quarter-x64-pipeline")
	boxAverage := len(os.Args) == 6 && (os.Args[5] == "box-average" || os.Args[5] == "box-rolling" || os.Args[5] == "box-rolling-x64")
	orderedStreams := len(os.Args) == 6 && os.Args[5] == "ordered-streams"
	integerAffine := len(os.Args) == 6 && os.Args[5] == "integer-affine-scale-chains"
	wideStreams := len(os.Args) == 6 && os.Args[5] == "native-wide-stream"
	qwordProducts := len(os.Args) == 6 && (os.Args[5] == "qword-products" || strings.HasPrefix(os.Args[5], "qword-constants") || strings.HasPrefix(os.Args[5], "integer-fir") || strings.HasPrefix(os.Args[5], "affine-products"))
	armUnary := len(os.Args) == 6 && os.Args[5] == "arm64-unary"
	armSwizzle := len(os.Args) == 6 && os.Args[5] == "arm64-swizzle"
	armStreams := armUnary || armSwizzle || (len(os.Args) == 6 && (os.Args[5] == "arm64-streams" || os.Args[5] == "arm64-memory"))
	mapFusion := len(os.Args) == 6 && (os.Args[5] == "map-fusion" || os.Args[5] == "map-fusion-hand4")
	mapPrefixes := len(os.Args) == 6 && (os.Args[5] == "map-prefix" || os.Args[5] == "map-prefix-chain")
	mapChannel := len(os.Args) == 6 && os.Args[5] == "map-channel-chain"
	mapChain := len(os.Args) == 6 && (os.Args[5] == "map-chain" || os.Args[5] == "map-chain-hand4" || os.Args[5] == "map-clamp" || os.Args[5] == "map-clamp-hand4")
	mapReduction := len(os.Args) == 6 && (os.Args[5] == "map-reduction" || os.Args[5] == "map-reduction4" ||
		os.Args[5] == "map-statistics" || os.Args[5] == "map-statistics-packed")
	mapMasks := len(os.Args) == 6 && (os.Args[5] == "map-masked" || os.Args[5] == "map-word-uniform")
	chachaSwizzle := len(os.Args) == 6 &&
		(os.Args[5] == "arm64-chacha" || strings.HasPrefix(os.Args[5], "chacha-"))
	taggedComposed := len(os.Args) == 6 && os.Args[5] == "tagged-composed"
	nativeQ15 := len(os.Args) == 6 && os.Args[5] == "native-q15"
	quantizePack := len(os.Args) == 6 && (os.Args[5] == "quantize-pack" || os.Args[5] == "quantize-pack-signed")
	halfRangeWindows := len(os.Args) == 6 && (os.Args[5] == "half-range-windows" || os.Args[5] == "channel-half-range")
	neutralCopyResume := len(os.Args) == 6 && os.Args[5] == "neutral-copy-resume"
	fixedRuns := len(os.Args) == 6 && os.Args[5] == "fixed-runs"
	bitwiseGroups := neutralCopyResume || fixedRuns || len(os.Args) == 6 &&
		(os.Args[5] == "bitwise-groups" || os.Args[5] == "native-bitwise" || os.Args[5] == "bitwise-end-tiles" || os.Args[5] == "bitwise-preset" || os.Args[5] == "packed-nibble-lookup" || os.Args[5] == "native-nibble-lookup" ||
			os.Args[5] == "bitwise-sparse" || os.Args[5] == "bitwise-adaptive" || os.Args[5] == "bitwise-resume" ||
			os.Args[5] == "neutral-audio" || os.Args[5] == "neutral-copy" || os.Args[5] == "neutral-bitmap" || os.Args[5] == "neutral-intersection" ||
			os.Args[5] == "fixed-point-maps" || os.Args[5] == "stable-average" || os.Args[5] == "parity-update" || os.Args[5] == "parity-alias")
	swarByteCounts := len(os.Args) == 6 && (os.Args[5] == "swar-byte-counts" || os.Args[5] == "byte-reduction" || os.Args[5] == "byte-batches" || os.Args[5] == "byte-batches-compact" || os.Args[5] == "byte-batches-cursor" || os.Args[5] == "byte-batches-banks")
	wideSignCounts := len(os.Args) == 6 && (os.Args[5] == "wide-sign-counts" || os.Args[5] == "word-sign-loop")
	batchSingle := len(os.Args) == 6 && (os.Args[5] == "batch-single" || os.Args[5] == "batch-single-refine")
	utf16Length := len(os.Args) == 6 && (os.Args[5] == "utf16-length-group" || os.Args[5] == "utf16-length-seams" || os.Args[5] == "utf16-length-auto" || os.Args[5] == "utf16-length-outlined" || os.Args[5] == "utf16-length-defaults" || os.Args[5] == "utf16-threshold-counts")
	jsonStructural := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "json-structural")
	jsonChildren := jsonStructural && strings.HasSuffix(os.Args[2], "_children.bin")
	scanExtrema := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "scan-extrema")
	signScan := len(os.Args) == 6 && os.Args[5] == "sign-scan"
	sampledEquality := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "sampled-equality")
	sparseFields := len(os.Args) == 6 && strings.HasPrefix(os.Args[5], "sampled-equality-sparse")
	fullEquality := sampledEquality || len(os.Args) == 6 && os.Args[5] == "full-equality"
	deltaCount := len(os.Args) == 6 && (os.Args[5] == "delta-count" || os.Args[5] == "delta-count-mixed" || os.Args[5] == "delta-count-packed")
	adlerGroups := len(os.Args) == 6 &&
		(os.Args[5] == "adler-groups" || os.Args[5] == "adler-byte-dots" || os.Args[5] == "adler-pairwise" ||
			os.Args[5] == "adler-word-locals" || os.Args[5] == "adler-bounded-dot" || os.Args[5] == "adler-pair-weights" ||
			os.Args[5] == "adler-scan" || os.Args[5] == "adler-word-group" || os.Args[5] == "adler-word-batch" || os.Args[5] == "adler-word-wide" ||
			os.Args[5] == "adler-bulk-copy" || os.Args[5] == "adler-indexed-copy" ||
			os.Args[5] == "adler-narrow-reductions" || os.Args[5] == "adler-factor-weights" || os.Args[5] == "zlib-forward")
	flacPack := len(os.Args) == 6 && (strings.HasPrefix(os.Args[5], "flac-pack") || os.Args[5] == "flac-word-reduce")
	constantDots := len(os.Args) == 6 &&
		(os.Args[5] == "constant-byte-dots" || os.Args[5] == "constant-byte-dot-scratch" || os.Args[5] == "signed-byte-dots" ||
			os.Args[5] == "native-byte-differences" || os.Args[5] == "constant-byte-pairs" || os.Args[5] == "word-constant-byte-pairs")
	halfwordDots := len(os.Args) == 6 && (os.Args[5] == "constant-halfword-dots" || os.Args[5] == "biased-halfword-dots" ||
		os.Args[5] == "narrow-words" || os.Args[5] == "q15-words" || os.Args[5] == "q15-stereo" ||
		os.Args[5] == "widened-arithmetic" || os.Args[5] == "widened-paired-products" || os.Args[5] == "widened-coefficients" || os.Args[5] == "widened-words" || os.Args[5] == "signed-uniform-saturation" ||
		os.Args[5] == "uniform-clamp-levels" || os.Args[5] == "clamp-stream" || os.Args[5] == "weighted-average")
	bitmapCounts := len(os.Args) == 6 && (os.Args[5] == "word-popcount-loads" || os.Args[5] == "word-popcount-shuffle" || os.Args[5] == "bitmap-map-count" ||
		os.Args[5] == "bitmap-map-count-word" || os.Args[5] == "bitmap-map-count-byte" || os.Args[5] == "word-map-scratch" ||
		os.Args[5] == "word-grouped-popcount" || os.Args[5] == "word-wide-popcount" || os.Args[5] == "word-wide-popcount-schedule")
	stereoStores := len(os.Args) == 6 && (os.Args[5] == "stereo-byte-stores" ||
		os.Args[5] == "stereo-halfword-stores" || os.Args[5] == "native-stereo-shuffles")
	laneMemory := len(os.Args) == 6 && (os.Args[5] == "lane-memory" || os.Args[5] == "lane-shuffle-share")
	prefixCarry := len(os.Args) == 6 && (os.Args[5] == "prefix-carry" || os.Args[5] == "prefix-carry-mutable" ||
		os.Args[5] == "prefix-carry-words")
	channelShuffles := stereoStores || len(os.Args) == 6 && (os.Args[5] == "channel-shuffle" ||
		os.Args[5] == "native-channel-interleave" || os.Args[5] == "native-quad-channels" ||
		os.Args[5] == "word-stride4-gather") || laneMemory || prefixCarry
	rotatedFingerprint := len(os.Args) == 6 && os.Args[5] == "map-fingerprint-rotations"
	nativeMagnitude := len(os.Args) == 6 && (os.Args[5] == "native-magnitude" || os.Args[5] == "native-magnitude-compose")
	bulkMemory := len(os.Args) == 6 &&
		(os.Args[5] == "reverse-bulk" || os.Args[5] == "reverse-word-bulk" || os.Args[5] == "pattern-fill" ||
			os.Args[5] == "word-pattern-fill")
	byteDots := constantDots || (len(os.Args) == 6 && (os.Args[5] == "byte-dots" || os.Args[5] == "strict-byte-dots" || os.Args[5] == "guarded-byte-dots"))
	erasureMix := len(os.Args) == 6 && os.Args[5] == "erasure-cursor-mix"
	erasurePortable := len(os.Args) == 6 && os.Args[5] == "erasure-portable"
	parityUpdate := len(os.Args) == 6 && (os.Args[5] == "erasure-parity-update" || os.Args[5] == "erasure-parity-native")
	erasure := erasureMix || erasurePortable || parityUpdate || len(os.Args) == 6 && (os.Args[5] == "word-affine" || os.Args[5] == "erasure-cursor")
	threeInputs := len(os.Args) == 6 && os.Args[5] == "three-channel-fingerprint"
	floatFallback := len(os.Args) == 6 && (os.Args[5] == "float-fallback" || os.Args[5] == "float-lanes" || os.Args[5] == "float-fused" || os.Args[5] == "float-scratch")
	mapOutputs := stereoStores || rotatedFingerprint || threeInputs || floatFallback || len(os.Args) == 6 && (os.Args[5] == "map-outputs" || os.Args[5] == "map-outputs-preset" ||
		os.Args[5] == "map-fingerprint" || os.Args[5] == "map-fingerprint-helpers" || os.Args[5] == "map-fingerprint-sources" ||
		os.Args[5] == "map-fingerprint-pipeline" || os.Args[5] == "map-outputs-statistics" ||
		os.Args[5] == "float-fingerprint" || strings.HasPrefix(os.Args[5], "map-forward-windows") || strings.HasPrefix(os.Args[5], "map-output-fingerprint"))
	mapDiamond := len(os.Args) == 6 && os.Args[5] == "map-outputs-diamond"
	hashFallback := len(os.Args) == 6 && (os.Args[5] == "xxh-fallback" || os.Args[5] == "xxh-fallback-rotate")
	hashStripes := hashFallback || len(os.Args) == 6 && (os.Args[5] == "xxh-stripe" || os.Args[5] == "xxh-pipeline" || os.Args[5] == "xxh-signal-tags")
	wideLaneCounts := len(os.Args) == 6 && os.Args[5] == "wide-lane-count"
	floatStreams := len(os.Args) == 6 && (os.Args[5] == "float-sign" || os.Args[5] == "float-sign-experiment" ||
		os.Args[5] == "float-extrema" || os.Args[5] == "integer-float" || os.Args[5] == "dyadic-float" ||
		os.Args[5] == "fractional-q15" || os.Args[5] == "boost-q15" || os.Args[5] == "float-blend" ||
		os.Args[5] == "byte-float-blend" || os.Args[5] == "amd64-streams" || os.Args[5] == "portable-fp-streams" ||
		os.Args[5] == "portable-unary-maps")
	projectedByteSets := len(os.Args) == 6 && os.Args[5] == "projected-byte-sets"
	floatReciprocal := len(os.Args) == 6 && (os.Args[5] == "float-reciprocal" || os.Args[5] == "float-reciprocal-runtime")
	morphologyStages := stencilRows || len(os.Args) == 6 && (os.Args[5] == "morphology-stages" || os.Args[5] == "morphology-stages-swar" || os.Args[5] == "morphology-stencil-masks" || os.Args[5] == "morphology-stencil-mixed" || os.Args[5] == "morphology-stencil-roll" || os.Args[5] == "morphology-stencil-packing")
	ternaryLogic := len(os.Args) == 6 && (os.Args[5] == "ternary-logic" || os.Args[5] == "literal-mask-logic")
	mixedSeeds := len(os.Args) == 6 && (os.Args[5] == "mixed-seeds" || os.Args[5] == "mixed-seed-pipeline")
	populationStream := len(os.Args) == 6 && (os.Args[5] == "population-stream" || os.Args[5] == "population-stores" || os.Args[5] == "population-store-schedules")
	thresholdWindows := len(os.Args) == 6 && os.Args[5] == "threshold-windows"
	packedMaskStreams := len(os.Args) == 6 && (os.Args[5] == "sum-thresholds" || os.Args[5] == "paired-signs")
	windowFanout := len(os.Args) == 6 && os.Args[5] == "window-fanout"
	mapJoin := mapDiamond || windowFanout || len(os.Args) == 6 && os.Args[5] == "map-outputs-join"
	outputAlias := os.Getenv("AS_SIMD_OUTPUT_ALIAS")
	aliasFirst := outputAlias == "first-input"
	alignmentInPlace := len(os.Args) == 6 && os.Args[5] == "alignment-in-place"
	alignmentSelected := len(os.Args) == 6 && os.Args[5] == "alignment-selected"
	alignmentWidth := len(os.Args) == 6 && os.Args[5] == "alignment-width"
	parityAlias := len(os.Args) == 6 && os.Args[5] == "parity-alias"
	neutralBitmap := len(os.Args) == 6 && (os.Args[5] == "neutral-bitmap" || os.Args[5] == "neutral-intersection")
	fixedPoint := len(os.Args) == 6 && os.Args[5] == "fixed-point-maps"
	stableAverage := len(os.Args) == 6 && os.Args[5] == "stable-average"
	firInPlace := len(os.Args) == 6 && os.Args[5] == "integer-fir-in-place"
	if outputAlias != "" && !(outputAlias == "final-input" && mapOutputs && !threeInputs) &&
		!(aliasFirst && (alignmentInPlace || alignmentSelected || alignmentWidth || parityAlias || neutralBitmap || neutralCopyResume || fixedPoint || fixedRuns || stableAverage || mapMasks || firInPlace || (len(os.Args) == 6 && os.Args[5] == "neutral-audio"))) {
		panic("output alias layout is unavailable for this benchmark suite")
	}
	if alignmentInPlace && !aliasFirst {
		panic("alignment-in-place requires AS_SIMD_OUTPUT_ALIAS=first-input")
	}
	textStatistics := len(os.Args) == 6 && (os.Args[5] == "text-statistics" || os.Args[5] == "text-statistics-hand" ||
		os.Args[5] == "text-statistics-table" || os.Args[5] == "text-statistics-banks" || os.Args[5] == "text-statistics-groups" ||
		os.Args[5] == "text-statistics-gp" || os.Args[5] == "word-text-statistics" || os.Args[5] == "word-text-hand" || os.Args[5] == "word-text-shared" ||
		os.Args[5] == "word-text-reduction")
	if len(os.Args) == 6 {
		suite := os.Args[5]
		switch suite {
		case "hex-quartets":
			profiles = []string{"prior", "default"}
			kernels = []string{"validateHex4", "decodeHex4"}
		case "runtime-morphology", "runtime-morphology-default", "runtime-morphology-swar", "runtime-morphology-native-pairs",
			"runtime-morphology-rectangular", "runtime-morphology-rectangular-default":
			profiles = []string{"plain", "control", "hand", "tree", "packed"}
			kernels = []string{"dilateRuntime3", "erodeSignedRuntime5", "dilateRuntime9"}
			if suite == "runtime-morphology-default" {
				profiles = []string{"plain", "hand", "default"}
			} else if suite == "runtime-morphology-swar" {
				profiles = []string{"plain", "hand", "polyfill", "control", "words", "pairs"}
			} else if suite == "runtime-morphology-native-pairs" {
				profiles = []string{"plain", "hand", "tree", "packed", "packed-pairs"}
			} else if suite == "runtime-morphology-rectangular" || suite == "runtime-morphology-rectangular-default" {
				profiles = []string{"plain", "hand", "tree2", "packed-pairs", "tree4"}
				if suite == "runtime-morphology-rectangular-default" {
					profiles = []string{"plain", "hand", "default"}
				}
				kernels = []string{"dilateMask5x3", "erodeMask5x5", "dilateMask9x3"}
			}
			var err error
			byteThreshold, err = strconv.Atoi(os.Getenv("AS_SIMD_BYTE_THRESHOLD"))
			must(err)
			if byteThreshold < 0 || byteThreshold > 255 {
				panic("runtime morphology requires a byte threshold")
			}
		case "runtime-qword-shifts":
			profiles = []string{"plain", "control", "hand", "mixed", "gp"}
			kernels = []string{"configurableHash", "shiftedFingerprint"}
			byteThreshold = 19
		case "mixed-two-source", "mixed-two-source-inputs":
			profiles = []string{"plain", "hand", "gp-loads", "vector-loads"}
			if suite == "mixed-two-source-inputs" {
				profiles = append(profiles, "vector-inputs", "inputs-gp-store", "simd", "all-gp")
			}
			kernels = []string{"saltedFinalize"}
		case "masked-mixer", "masked-mixer-runtime", "masked-mixer-runtime-all", "masked-mixer-constant":
			profiles = []string{"plain", "hand", "control", "vector", "words"}
			kernels = []string{"maskedFingerprint"}
			if maskedRuntime {
				kernels = []string{"maskedRuntimeFingerprint"}
			}
			if suite == "masked-mixer-runtime-all" {
				profiles = append(profiles, "all-vector", "all-words")
			}
			if suite == "masked-mixer-constant" {
				profiles = append(profiles, "all-words", "split", "parallel", "split-parallel")
			}
		case "selected-mask-tests", "selected-mask-tests-swar", "selected-mask-predicates":
			profiles = []string{"plain", "control", "hand", "auto"}
			if suite == "selected-mask-tests-swar" {
				profiles = []string{"plain", "polyfill", "control", "auto"}
			}
			kernels = []string{"opaqueGroups", "activeLeft", "matchingStatus", "cleanMetadata"}
			if suite == "selected-mask-predicates" {
				kernels = kernels[:2]
			}
		case "vector-concat":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"joinPair", "joinThree", "joinSlice"}
		case "base-byte-dots", "word-byte-dots":
			profiles = []string{"plain", "control", "auto"}
			if wordByteDots {
				profiles = []string{"plain", "control", "packed", "center", "scalar"}
			}
			kernels = []string{"scanSigned", "scanUnsigned", "scanMixed", "scanHalfDots"}
		case "ordered-streams":
			profiles = []string{"plain", "control", "ordered4", "ordered8", "ordered16"}
		case "structural-mask":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"countBrackets", "countBracketsOrQuotes"}
			scalar = kernels
		case "rotated-byte-counts":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"jsonStructural", "sourceBrackets", "operatorBytes"}
			scalar = kernels
		case "map-output-fingerprint":
			profiles = []string{"plain", "hand", "control", "words1", "words2", "words4", "words8", "stagger4"}
			kernels = []string{"mixOutputFingerprint", "lumaOutputFingerprint", "stereoOutputFingerprint"}
		case "map-output-fingerprint-schedule":
			profiles = []string{"plain", "hand", "words8", "index4", "index8", "flat4", "flat8", "pack4", "pack8", "indexpack8", "flatpack4", "flatpack8"}
			kernels = []string{"mixOutputFingerprint", "lumaOutputFingerprint", "stereoOutputFingerprint"}
		case "map-output-fingerprint-packed":
			profiles = []string{"plain", "control", "hand", "vectors", "words2", "words4", "auto"}
			kernels = []string{"pcmFingerprint", "pixelFingerprint"}
		case "map-output-fingerprint-monitor":
			profiles = []string{"plain", "control", "hand", "vectors", "staged", "words2", "auto"}
			kernels = []string{"pcmMonitor", "lumaMonitor"}
		case "float-formats-packed-meter":
			profiles = []string{"plain", "control", "hand", "direct", "pack", "split", "auto"}
			kernels = []string{"pcmMeter", "lumaMeter"}
		case "map-forward-windows":
			profiles = []string{"plain", "hand", "register1", "register2", "register4", "register8", "memory4"}
			kernels = []string{"lumaWindow", "pcmPeakWindow", "depthWindow"}
		case "map-forward-windows-tuned":
			profiles = []string{"plain", "control", "hand8", "memory8", "selected"}
			kernels = []string{"lumaWindow", "pcmPeakWindow", "depthWindow"}
		case "float-reciprocal", "float-reciprocal-runtime":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"stereoPcm", "imageChannels", "unitConversion", "distanceBinning"}
		case "box-sums":
			profiles = []string{"plain", "hand", "1", "2", "4", "4-index"}
			kernels = []string{"blur4x4", "sumBytes4x5", "sumHalfwords4x7", "sumWords4x3"}
		case "wide-box-sums":
			profiles = []string{"plain", "hand", "auto", "1", "2"}
			kernels = []string{"sumBytes4x17", "sumHalfwords4x13", "sumWords4x17"}
		case "weighted-box-sums":
			profiles = []string{"plain", "hand", "auto"}
			kernels = []string{"edgeHalfwords4x9", "weightedEdgeHalfwords4x9", "weightedEdgeWords4x5"}
		case "separable-box-sums":
			profiles = []string{"plain", "hand", "auto"}
			kernels = []string{"smoothHalfwords4x5", "gradientHalfwords4x5", "tentWords4x5"}
		case "grouped-box-sums":
			profiles = []string{"plain", "hand", "auto"}
			kernels = []string{"laplacianHalfwords3x3", "ridgeHalfwords3x5", "embossHalfwords4x5"}
		case "portable-box-sums":
			profiles = []string{"plain", "native", "polyfill", "prior", "auto"}
			kernels = []string{"smoothHalfwords4x5", "gradientHalfwords4x5", "tentWords4x5"}
		case "portable-grouped-box-sums":
			profiles = []string{"plain", "native", "polyfill", "prior", "auto"}
			kernels = []string{"laplacianHalfwords3x3", "ridgeHalfwords3x5", "embossHalfwords4x5"}
		case "sqrt-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"iqGate", "distanceLimit", "radiusGate64"}
		case "div-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"audioGate", "sensorGate", "distanceGate64"}
		case "affine-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"calibratedMagnitude", "calibratedSensor", "calibratedDistance64"}
		case "float-ranges":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"validatedGain", "symmetricLimit", "depthWindow", "blockGain"}
		case "round-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"quantizedGain", "floorDistance", "ceilDeadline", "truncatedMix"}
		case "dynamic-round-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"sensorBinGate", "timestampGate", "magnitudeGate", "intervalOverlap"}
		case "int-float-gates":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"counterDisplayGate", "signedGridGate", "positionBins", "timestampGain"}
		case "int-float-pairs":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"pcmOrder", "pixelLimit", "fixedDepth", "positionOrder", "timestampBlend"}
		case "lane-intervals":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"channelWindow", "wrappedSequence", "positionBand", "signedTimeWindow", "timestampWindow"}
		case "morphology-stencil-rows", "morphology-stencil-rows-index":
			profiles = []string{"plain", "default", "hand", "rows", "rows-chain"}
			if suite == "morphology-stencil-rows-index" {
				profiles = []string{"plain", "default", "hand", "rows-index"}
			}
			kernels = []string{"dilateMask3x3", "erodeMask4x5", "depthMask4x5", "erodeMask4x9"}
		case "morphology-stencil-masks", "morphology-stencil-mixed", "morphology-stencil-roll", "morphology-stencil-packing":
			profiles = []string{"plain", "control", "hand", "bits", "packed"}
			if suite == "morphology-stencil-mixed" {
				profiles = append(profiles, "mixed")
			} else if suite == "morphology-stencil-roll" {
				profiles = []string{"plain", "default", "hand", "roll1", "roll4"}
			} else if suite == "morphology-stencil-packing" {
				profiles = []string{"plain", "default", "hand", "packed-roll"}
			}
			kernels = []string{"openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"}
		case "morphology-stages", "morphology-stages-swar":
			profiles = []string{"plain", "control", "hand", "auto"}
			if suite == "morphology-stages-swar" {
				profiles = []string{"plain", "control", "hand", "direct", "auto"}
			}
			kernels = []string{"openByte", "closePixelChannel", "openHeight", "closeDepth"}
		case "ternary-logic":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"consensusMask", "disagreementMask", "unanimousMask", "maskedAgreement"}
		case "literal-mask-logic":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"channelOverlay", "parityOverlay", "protectedOverlay"}
		case "four-input-logic":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"priorityOverlay", "gatedDifference", "blockedUnion"}
		case "mixed-seeds", "mixed-seed-pipeline":
			profiles = []string{"plain", "control", "hand", "auto"}
			if suite == "mixed-seed-pipeline" {
				profiles = []string{"plain", "control", "hand", "serial", "auto"}
			}
			kernels = []string{"seededIndex", "combineFingerprints", "offsetFingerprint"}
		case "wide-lane-count":
			profiles = []string{"plain", "control", "hand", "lanes", "packed"}
			kernels = []string{"audioClipCount", "floatSampleSummary", "telemetryCount", "integerWatermark"}
		case "float-sign", "float-sign-experiment":
			profiles = []string{"plain", "control", "hand", "simd", "gp", "mixed"}
			if suite == "float-sign-experiment" {
				profiles = append(profiles, "gp-popcnt", "gp-extract", "gp8")
			}
			kernels = []string{"energyPolarity32", "correlationPolarity32", "energyPolarity64", "separatePolarity32"}
		case "float-extrema":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"nearerDepth", "peakEnvelope", "limitSpectrum"}
		case "label-threshold":
			profiles = []string{"plain", "control", "hand", "auto", "polyfill", "swar-control", "swar"}
			kernels = []string{"confidenceMask", "quieterSamples", "validField"}
		case "integer-float":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"pcmMixGain", "pixelGain", "depthOffset"}
		case "dyadic-float":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"dryWetMix", "sensorBias", "conservativeDepth"}
		case "fractional-q15":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"softFader", "nearestFader", "sensorBias"}
		case "boost-q15":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"makeupGain", "invertAndBoost", "sensorBoost", "invertSensor"}
		case "amd64-streams", "portable-fp-streams", "portable-unary-maps":
			profiles = []string{"plain", "control", "typed2", "typed4", "staged4", "staged8", "words4"}
			if suite == "portable-fp-streams" {
				profiles = []string{"plain", "control", "typed4", "staged4", "serial4", "words4"}
			}
			if suite == "portable-unary-maps" {
				profiles = []string{"plain", "control", "prefix4", "ordered4", "serial4", "serial8"}
			}
			kernels = []string{"audioDifference", "audioMix", "lumaBrightness", "pcmMagnitude", "thresholdImage", "vectorBias", "vectorGain"}
		case "float-blend":
			profiles = []string{"plain", "control", "hand", "half-up", "ceil"}
			kernels = []string{"dryWetMix", "lumaBlendQuarter", "centerChannel", "exposureMean"}
		case "byte-float-blend":
			profiles = []string{"plain", "control", "hand", "half-up", "ceil"}
			kernels = []string{"lumaQuarter", "exposureBytes", "featureQuarter", "featureMean"}
		case "projected-byte-sets":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"utf8NonLeading", "hexCandidates", "numberCandidates", "tokenCandidates"}
			scalar = kernels
		case "scan-extrema":
			profiles = []string{"plain", "control", "hand", "extrema", "any"}
			kernels = []string{"findControlByte", "findNegativePeak", "findHighCounter"}
		case "scan-extrema-layout":
			profiles = []string{"plain", "legacy", "hand", "guarded"}
			kernels = []string{"findControlByte", "findNegativePeak", "findHighCounter"}
		case "population-stream":
			profiles = []string{"plain", "control", "hand", "simd", "gp", "mixed"}
			kernels = []string{"cardinalityTotal", "hammingTotal", "maskedIntersectionTotal"}
		case "population-stores", "population-store-schedules":
			profiles = []string{"plain", "control", "hand", "simd", "gp", "mixed"}
			if suite == "population-store-schedules" {
				profiles = append(profiles, "words", "mixed-words", "staged-words")
			}
			kernels = []string{"markIntersection", "markChange", "markUnion"}
		case "threshold-windows":
			profiles = []string{"plain", "polyfill", "control", "auto"}
			kernels = []string{"brightEdges", "shadowMask", "signedSignal", "lowResidual"}
		case "window-fanout":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"lumaEnvelope", "pcmEnvelope", "depthEnvelope"}
		case "pixel-widen":
			profiles = []string{"plain", "simd", "hand", "control", "auto"}
			kernels = []string{"luma8To10"}
		case "pixel-widen-native":
			profiles = []string{"plain", "auto", "pairs2", "pairs4", "pairs8", "zip4", "zip8"}
			kernels = []string{"luma8To10", "pcm8To16", "depth16To32"}
		case "pixel-widen-maps":
			profiles = []string{"plain", "hand", "auto", "pairs2", "pairs4", "pairs8", "unfused8"}
			kernels = []string{"lumaAlpha", "pcmMix32", "pcmWindow", "pcmGain"}
		case "native-shifted-narrow":
			profiles = []string{"plain", "hand", "control", "shifted", "pairwise", "packed"}
			kernels = []string{"pcmShift16", "luma16To8", "pcmEnvelope", "stereoRound", "stereoFloor"}
		case "sign-scan":
			profiles = []string{"scan-control-wago", "scan-lazy-wago", "scan-default-wago"}
			kernels = []string{"firstStringEvent"}
		case "delta-count", "delta-count-mixed", "delta-count-packed":
			profiles = []string{"plain", "control", "hand", "ordered", "staged"}
			if suite == "delta-count-mixed" {
				profiles = []string{"staged", "staged8", "mixed", "mixed8", "extract"}
			} else if suite == "delta-count-packed" {
				profiles = []string{"plain", "control", "hand", "staged", "staged8", "narrow", "narrow8", "narrow-gp8"}
			}
			kernels = []string{"deltaChanged", "deltaMatched"}
		case "full-equality":
			profiles = []string{"plain", "direct", "control", "auto", "hand"}
			kernels = []string{"bytes", "words", "pixels", "ids", "surrogateGroups"}
			scalar = []string{"surrogateGroups"}
		case "sampled-equality":
			profiles = []string{"plain", "control", "auto", "native-auto", "hand"}
			kernels = []string{"alpha", "depth", "timestamp", "codeUnitPage"}
		case "sampled-equality-mixed":
			profiles = []string{"plain", "native-auto", "swar-auto", "vector4", "gp4", "mixed4"}
			kernels = []string{"alpha", "depth", "timestamp", "codeUnitPage"}
		case "sampled-equality-auto-mixed":
			profiles = []string{"plain", "native-auto", "swar-auto", "mixed4", "words8", "mixed8"}
			kernels = []string{"alpha", "depth", "timestamp", "codeUnitPage"}
		case "sampled-equality-adaptive":
			profiles = []string{"plain", "native-auto", "swar-auto", "mixed8", "shuffle4", "narrow8", "field-adaptive"}
			kernels = []string{"alpha", "depth", "timestamp", "codeUnitPage"}
		case "sampled-equality-sparse":
			profiles = []string{"plain", "narrow8", "words8", "mixed8"}
			kernels = []string{"recordId", "statusFlags", "idAndType"}
		case "sampled-equality-sparse-selected":
			profiles = []string{"plain", "shipping", "selected"}
			kernels = []string{"recordId", "statusFlags", "idAndType"}
		case "sampled-equality-sparse-trimmed":
			profiles = []string{"plain", "words8", "hand", "trim8"}
			kernels = []string{"recordId", "statusFlags", "idAndType"}
		case "sampled-equality-sparse-trim32":
			profiles = []string{"plain", "words8", "hand", "trim8", "trim32"}
			kernels = []string{"recordId", "statusFlags", "idAndType"}
		case "sampled-equality-sparse-candidates":
			profiles = []string{"plain", "shipping", "hand", "mixed8", "trim32"}
			kernels = []string{"recordId", "statusFlags", "idAndType"}
		case "flac-pack12":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-even":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-all":
			profiles = []string{"control", "auto", "mixed", "words"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-words":
			profiles = []string{"simd", "control", "auto"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc":
			profiles = []string{"plain", "control", "auto", "hand", "words-control", "words"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc-mixed":
			profiles = []string{"control", "gp", "extract", "words"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc-copy":
			profiles = []string{"control", "hand"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc-copy-schedule":
			profiles = []string{"control", "simd", "words", "late"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc-copy-split":
			profiles = []string{"control", "words", "split"}
			kernels = []string{"encodePackedFrame"}
		case "flac-pack-crc-copy-entry":
			profiles = []string{"control", "words", "split", "entry"}
			kernels = []string{"encodePackedFrame"}
		case "flac-word-reduce":
			profiles = []string{"simd", "control", "auto", "crc"}
			kernels = []string{"encodePackedFrame"}
		case "channel-shuffle":
			profiles = []string{"plain", "direct", "control", "hand", "auto"}
			kernels = []string{"interleaveLow", "interleaveHigh", "extractStereoRight", "splitRedGreen"}
		case "lane-memory", "lane-shuffle-share":
			profiles = []string{"plain", "direct", "control", "hand", "auto"}
			if suite == "lane-shuffle-share" {
				profiles = []string{"plain", "control", "hand", "shared", "auto"}
			}
			kernels = []string{"rgbxToRgb", "rgbToRgbx"}
		case "prefix-carry", "prefix-carry-mutable", "prefix-carry-words":
			profiles = []string{"plain", "control", "hand", "auto"}
			if suite == "prefix-carry-mutable" {
				profiles = append(profiles, "contiguous")
			}
			if suite == "prefix-carry-words" {
				profiles = append(profiles, "multiply", "independent", "mixed", "vector")
			}
			kernels = []string{"pngGraySub", "pngRgbSub", "pngRgbaSub", "pcmStereoDelta", "xorDelta"}
		case "native-magnitude", "native-magnitude-compose":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"pcmMagnitude", "residualMagnitude", "wideMagnitude"}
		case "word-stride4-gather":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"splitRedGreen", "splitBlueAlpha"}
		case "stereo-byte-stores", "stereo-halfword-stores":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"splitStereo", "splitStereoRightFirst"}
		case "native-stereo-shuffles":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"splitByteStereo", "splitByteStereoRightFirst", "splitHalfwordStereo", "splitHalfwordStereoRightFirst"}
		case "native-channel-interleave":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"interleaveLow", "interleaveHigh", "interleaveHalfwordLow", "interleaveHalfwordHigh", "packLumaAlpha"}
		case "native-quad-channels":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"extractRed", "extractAlpha"}
		case "json-structural":
			profiles = []string{"plain", "control", "swar", "escapes", "bits"}
			kernels = []string{"scan"}
		case "json-structural-experiments":
			profiles = []string{"bits", "subtract", "classify", "compact"}
			kernels = []string{"scan"}
		case "json-structural-sparse-events":
			profiles = []string{"bits", "plain", "empty", "sparse", "leading"}
			kernels = []string{"scan"}
		case "json-structural-sparse-qualification":
			profiles = []string{"control", "plain", "auto-sparse"}
			kernels = []string{"scan"}
		case "json-structural-depth":
			profiles = []string{"auto-bits", "plain", "auto-depth"}
			kernels = []string{"scan"}
		case "json-structural-half", "json-structural-half-tail":
			profiles = []string{"shipping", "plain", "auto-" + strings.TrimPrefix(suite, "json-structural-")}
			kernels = []string{"scan"}
		case "json-structural-prefix", "json-structural-prefix-select":
			profiles = []string{"default", "plain", "auto-half-prefix", "auto-half-prefix-first"}
			if suite == "json-structural-prefix-select" {
				profiles = []string{"default", "plain", "auto-half-prefix-select"}
			}
			kernels = []string{"scan"}
			if jsonChildren {
				kernels = []string{"scanChildren"}
			}
		case "json-structural-late-events":
			profiles = []string{"default", "plain", "classify", "auto-late", "auto-lut"}
			kernels = []string{"scan"}
		case "json-structural-digits":
			profiles = []string{"control", "plain", "hybrid", "hybrid-mask", "hand"}
			kernels = []string{"scan"}
		case "json-structural-digit-streams":
			profiles = []string{"hybrid", "control", "plain", "stream", "narrow-run", "hand"}
			kernels = []string{"scan"}
		case "json-structural-digit-pages":
			profiles = []string{"hybrid", "plain", "page", "page-pair"}
			kernels = []string{"scan"}
		case "json-structural-digit-probes":
			profiles = []string{"hybrid", "plain", "page-once", "page-pair-once"}
			kernels = []string{"scan"}
		case "signed-blend":
			profiles = []string{"plain", "hand", "shift", "auto"}
			kernels = []string{"blend8", "blend16"}
		case "json-structural-polyfill":
			profiles = []string{"plain", "polyfill"}
			kernels = []string{"scan"}
		case "json-structural-words":
			profiles = []string{"plain", "words"}
			kernels = []string{"scan"}
		case "json-structural-words-vs-polyfill":
			profiles = []string{"polyfill", "words"}
			kernels = []string{"scan"}
		case "json-structural-words-packed":
			profiles = []string{"words", "plain", "words-packed"}
			kernels = []string{"scan"}
		case "word-mask-helpers":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"structuralMasks", "nonAsciiBlocks", "quietBlocks"}
			scalar = kernels
		case "word-mask-ranges":
			profiles = []string{"plain", "auto", "range", "hand"}
			kernels = []string{"quietBlocks"}
			scalar = kernels
		case "simd-mask-ranges":
			profiles = []string{"plain", "simd-control", "simd-range", "hand"}
			kernels = []string{"quietBlocks"}
			scalar = kernels
		case "unsigned-ranges", "unsigned-simd", "unsigned-words":
			profiles = []string{"plain", "hand", "simd-control", "simd-range", "word-control", "word-range"}
			if suite == "unsigned-simd" {
				profiles = []string{"plain", "hand", "simd-control", "simd-range"}
			} else if suite == "unsigned-words" {
				profiles = []string{"plain", "word-control", "word-range"}
			}
			kernels = []string{"lumaWindowBlocks", "sampleWindowBlocks", "wordWindowBlocks"}
			scalar = kernels
		case "outside-ranges":
			profiles = []string{"plain", "control", "hand", "auto", "swar-control", "swar"}
			kernels = []string{"clippedSampleBlocks", "rejectedSensorSamples", "rejectedDepthBlocks"}
			scalar = kernels
		case "json-indent-splats", "json-indent-union":
			profiles = []string{"plain", "swar-control", "swar"}
			if suite == "json-indent-union" {
				profiles[1] = "union-control"
			}
			kernels = []string{"scanIndentRuns"}
			scalar = kernels
		case "pcm-mask-mix":
			profiles = []string{"pcm-simd", "pcm-mix1", "pcm-mix2", "pcm-gp"}
			kernels = []string{"quietBlocks"}
			scalar = kernels
		case "word-mask-scratch":
			profiles = []string{"plain", "scratch-control", "scratch", "hand"}
			kernels = []string{"quietBlocks"}
			scalar = kernels
		case "utf16-length-group":
			profiles = []string{"plain", "control", "hand1", "hand2", "hand3", "hand4"}
			kernels = []string{"utf8_length_from_utf16"}
		case "utf16-length-seams":
			profiles = []string{"plain", "control", "hand5", "hand6"}
			kernels = []string{"utf8_length_from_utf16"}
		case "utf16-length-auto":
			profiles = []string{"plain", "installed-control", "hand6", "auto", "swar"}
			kernels = []string{"utf8_length_from_utf16"}
		case "utf16-length-defaults":
			profiles = []string{"plain", "previous", "default"}
			kernels = []string{"utf8_length_from_utf16"}
		case "utf16-length-outlined":
			profiles = []string{"plain", "control", "resume", "outlined", "outlined-ascii"}
			kernels = []string{"utf8_length_from_utf16"}
		case "utf16-threshold-counts":
			profiles = []string{"plain", "control", "hand", "narrow", "mixed", "default"}
			kernels = []string{"utf8_length_from_utf16"}
		case "affine-counts":
			profiles = []string{"plain", "control", "hand", "auto2", "auto4", "auto8", "wide4"}
			kernels = []string{"bmpByteLength", "jsonEscapeCount", "jsonSpaceCount", "nonAsciiUtf16"}
			scalar = kernels
		case "affine-counts-preset":
			profiles = []string{"plain", "control", "handwide", "selected"}
			kernels = []string{"bmpByteLength", "jsonEscapeCount", "jsonSpaceCount", "nonAsciiUtf16"}
			scalar = kernels
		case "buffer-addressing":
			profiles = []string{"plain", "control", "cursor", "index", "end", "aligned"}
			kernels = []string{"pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"}
		case "buffer-addressing-auto":
			profiles = []string{"plain", "control", "end", "auto4", "auto8"}
			kernels = []string{"pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"}
		case "buffer-addressing-pairs":
			profiles = []string{"plain", "control", "hand-pair", "hand-reverse", "pairs4", "pairs4r", "end4p", "end4pr", "end8p", "end8pr"}
			kernels = []string{"pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"}
		case "stream-ternary":
			profiles = []string{"plain", "hand", "control", "loads4r", "pairs4m", "gp4", "fold4r", "fold8r", "fold16r"}
			kernels = []string{"raidParity", "maskedDelta", "bitmapClear"}
		case "stream-ternary-preset":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"raidParity", "maskedDelta", "bitmapClear"}
		case "stream-ternary-pipeline":
			profiles = []string{"plain", "hand", "control", "fold4pipe", "fold8pipe"}
			kernels = []string{"raidParity", "maskedDelta", "bitmapClear"}
		case "stream-ternary-tile":
			profiles = []string{"plain", "hand", "control", "fold4tile", "fold8tile", "fold16tile"}
			kernels = []string{"raidParity", "maskedDelta", "bitmapClear"}
		case "word-affine":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"recoverTwo"}
		case "erasure-cursor":
			profiles = []string{"plain", "control", "hand", "one", "two", "four", "staged4"}
			kernels = []string{"recoverTwo"}
		case "erasure-cursor-mix":
			profiles = []string{"plain", "control", "word-control", "gp1", "gp2", "gp3", "word2", "word4", "word8", "word-staged8"}
			kernels = []string{"recoverTwo"}
		case "erasure-portable":
			profiles = []string{"plain", "control", "polyfill", "words", "hand", "auto", "pair1", "pair2", "pair4", "staged4"}
			kernels = []string{"recoverTwo"}
		case "erasure-parity-update":
			profiles = []string{"plain", "control", "polyfill", "words", "hand", "hand-simd", "mixed-p", "mixed-q", "auto"}
			kernels = []string{"updateParity"}
		case "erasure-parity-native":
			profiles = []string{"plain", "control", "hand-simd", "native"}
			kernels = []string{"updateParity"}
		case "map-fingerprint-rotations":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"previewFingerprint", "mixFingerprint"}
		case "map-fingerprint-helpers":
			profiles = []string{"plain", "prior", "packed"}
			kernels = []string{"previewFingerprint", "mixFingerprint"}
		case "map-fingerprint":
			profiles = []string{"plain", "hand4", "hand-words", "grouped", "words2", "words", "word-pack"}
			kernels = []string{"previewFingerprint", "mixFingerprint"}
		case "map-fingerprint-sources":
			profiles = []string{"plain", "hand-words", "hand-gather", "grouped", "words", "word-pack", "word-extract", "word-gather"}
			kernels = []string{"previewFingerprint", "mixFingerprint"}
		case "map-fingerprint-pipeline":
			profiles = []string{"plain", "hand-words", "previous", "default", "words", "words-index", "pipeline2", "pipeline4", "pipeline-index"}
			kernels = []string{"previewFingerprint", "mixFingerprint"}
		case "float-fingerprint":
			profiles = []string{"plain", "direct", "hand", "default", "grouped", "extract", "pipeline-index", "pipeline-vector", "pipeline-shared", "pipeline-first"}
			kernels = []string{"signalFingerprint"}
		case "float-fallback":
			profiles = []string{"plain", "direct", "hand", "default", "words", "inline", "auto"}
			kernels = []string{"signalFingerprint"}
		case "float-lanes":
			profiles = []string{"plain", "hand", "auto", "lanes"}
			kernels = []string{"signalFingerprint"}
		case "float-fused":
			profiles = []string{"plain", "hand", "lanes", "fused"}
			kernels = []string{"signalFingerprint"}
		case "float-scratch":
			profiles = []string{"plain", "hand", "fused", "local", "fp", "private"}
			kernels = []string{"signalFingerprint"}
		case "float-formats-signal":
			profiles = []string{"plain", "direct", "packed", "auto"}
			kernels = []string{"quantizeEnvelope32", "gridOverlap64", "pseudoClamp32"}
		case "float-formats-signal-native":
			profiles = []string{"plain", "hand", "default", "loads4", "floatStages2", "floatStages4", "floatStages8"}
			kernels = []string{"quantizeEnvelope32", "gridOverlap64", "pseudoClamp32"}
		case "float-formats-signal-memory":
			profiles = []string{"plain", "auto", "direct-store", "direct-memory"}
			kernels = []string{"quantizeEnvelope32", "gridOverlap64", "pseudoClamp32"}
		case "float-formats-signal-stream":
			profiles = []string{"plain", "auto", "direct2", "direct4", "direct8", "words4", "default"}
			kernels = []string{"quantizeEnvelope32", "gridOverlap64", "pseudoClamp32"}
		case "float-formats-signal-rounding":
			profiles = []string{"plain", "hand", "prior", "default", "edges2", "edges4", "edges8"}
			kernels = []string{"quantizeEnvelope32", "gridOverlap64", "pseudoClamp32"}
		case "three-channel-fingerprint":
			profiles = []string{"plain", "hand", "control", "index", "vector", "default"}
			kernels = []string{"threeChannelFingerprint"}
		case "map-outputs-join":
			profiles = []string{"plain", "control", "hand4", "interleaved", "default"}
			kernels = []string{"stereoLevelMix", "frameHighlightChanges"}
		case "map-outputs-diamond":
			profiles = []string{"plain", "control", "hand4", "interleaved", "default"}
			kernels = []string{"stereoClippingBands", "frameExposureBand"}
		case "map-outputs-statistics":
			profiles = []string{"plain", "control", "hand4", "packed", "default"}
			kernels = []string{"pcmMixStatistics", "lumaBlendStatistics"}
		case "map-outputs", "map-outputs-preset":
			profiles = []string{"plain", "control", "hand", "hand4", "hand-mixed", "interleaved", "grouped", "mixed", "extract"}
			if suite == "map-outputs-preset" {
				profiles = []string{"plain", "hand4", "default"}
			}
			kernels = []string{"exposureAndHighlights", "mixAndResidual", "gainAndConjugate"}
		case "text-statistics", "text-statistics-hand", "text-statistics-table", "text-statistics-banks", "text-statistics-groups", "text-statistics-gp", "word-text-statistics", "word-text-hand", "word-text-shared", "word-text-reduction":
			profiles = []string{"plain", "control", "hand", "hand-mixed", "fused", "mixed", "batch"}
			kernels = []string{"summarizeJson", "summarizeCsv"}
			if suite == "text-statistics-hand" {
				profiles = []string{"hand-batch", "batch"}
			}
			if suite == "text-statistics-table" {
				profiles = []string{"plain", "hand-batch", "default", "table", "table-mixed"}
			}
			if suite == "text-statistics-banks" {
				profiles = []string{"plain", "hand-batch", "default", "banks2", "banks4", "short", "short-banks2"}
			}
			if suite == "text-statistics-groups" {
				profiles = []string{"plain", "hand-batch", "default", "sum2", "sum4"}
			}
			if suite == "text-statistics-gp" {
				profiles = []string{"plain", "hand-batch", "default", "batch-gp"}
			}
			if suite == "word-text-statistics" {
				profiles = []string{"plain", "direct", "fused", "batch", "packed", "fused-packed"}
			}
			if suite == "word-text-hand" {
				profiles = []string{"hand-words", "fused", "batch", "fused-packed"}
			}
			if suite == "word-text-shared" {
				profiles = []string{"hand-words", "batch", "fused-packed", "batch-shared", "pack-shared"}
			}
			if suite == "word-text-reduction" {
				profiles = []string{"ordinary", "multiply"}
			}
		case "adler-groups":
			profiles = []string{"plain", "fused", "hand-mixed", "control", "vec2", "vec4", "mix2", "mix4", "gp2"}
			kernels = []string{"encodeStored"}
		case "zlib-forward":
			profiles = []string{"plain", "swar-control", "swar-auto"}
			kernels = []string{"encodeStored"}
		case "adler-byte-dots":
			profiles = []string{"plain", "hand", "control", "weights", "both"}
			kernels = []string{"encodeStored"}
		case "adler-pairwise", "adler-pair-weights":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"encodeStored"}
		case "adler-word-locals", "adler-bounded-dot":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"encodeStored"}
		case "adler-scan":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"adlerScan"}
		case "adler-word-group":
			profiles = []string{"plain", "control", "auto", "deferred", "hand", "mix-control", "mixed"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-word-batch":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-word-wide":
			profiles = []string{"plain", "native", "hand", "control", "auto"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-bulk-copy":
			profiles = []string{"plain", "native", "previous", "control", "auto", "paired"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-indexed-copy":
			profiles = []string{"plain", "native", "control", "auto", "paired", "bulk"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-narrow-reductions":
			profiles = []string{"plain", "hand", "control", "mix-control", "vector-control", "mixed", "vector"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "adler-factor-weights":
			profiles = []string{"plain", "hand", "control", "vector", "mixed", "factor-vector", "factor-mixed"}
			kernels = []string{"encodeStored", "adlerScan"}
		case "byte-dots":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"quantizedPairs", "pixelFilter", "quantizedQuads", "colorClipped"}
		case "strict-byte-dots":
			profiles = []string{"plain", "hand", "relaxed", "pack", "shuffle", "auto"}
			kernels = []string{"quantizedPairs", "pixelFilter", "quantizedQuads", "colorClipped"}
		case "guarded-byte-dots":
			profiles = []string{"relaxed", "guard"}
			kernels = []string{"quantizedPairs", "quantizedQuads"}
		case "constant-byte-dots", "constant-byte-dot-scratch":
			profiles = []string{"plain", "native", "direct", "control", "hand", "auto"}
			if suite == "constant-byte-dot-scratch" {
				profiles = []string{"auto", "private", "hand"}
			}
			kernels = []string{"stereoPairs", "adjacentContrast", "asymmetricPairs", "accumulateFourTaps", "unsignedPairs"}
		case "signed-byte-dots":
			profiles = []string{"plain", "direct", "control", "hand", "auto"}
			kernels = []string{"stereoDifference", "pixelGradient"}
		case "native-byte-differences":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"stereoDifference", "pixelGradient"}
		case "constant-byte-pairs":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"stereoSum", "stereoMidSide", "interpolateLuma"}
		case "word-map-scratch":
			profiles = []string{"auto", "private"}
			kernels = []string{"intersectionCount", "unionCount", "xorCount"}
		case "bitmap-map-count-word":
			profiles = []string{"plain", "direct", "control", "scalar", "hand", "auto"}
			kernels = []string{"intersectionCount", "unionCount", "xorCount"}
		case "bitmap-map-count":
			profiles = []string{"plain", "control", "hand", "fused", "auto"}
			kernels = []string{"intersectionCount", "unionCount", "xorCount"}
		case "bitmap-map-count-byte":
			profiles = []string{"plain", "control", "hand", "auto", "short"}
			kernels = []string{"intersectionCount", "unionCount", "xorCount"}
		case "word-popcount-loads":
			profiles = []string{"plain", "prior", "control", "hand", "auto"}
			kernels = []string{"bitmapCardinality", "bitmapIntersection", "hammingDistance"}
		case "wide-sign-counts":
			profiles = []string{"plain", "control", "hand", "shuffle", "narrow", "swar"}
			kernels = []string{"negativePcm32", "clippedFloat32"}
			scalar = kernels
		case "equal-input-maps":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"bitmapDifference", "lumaBlend", "pcmResidual"}
		case "equal-bitwise-maps":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"raidParity", "maskedDelta", "bitmapClear"}
		case "equal-mask-trees":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"composite", "maskedChange"}
		case "equal-wide-words":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"unmaskedChanges", "compositeChanges"}
		case "word-gain", "word-widened-gain":
			profiles = []string{"plain", "polyfill", "control", "hand", "auto"}
			kernels = []string{"pcmGain2", "pcmGain4", "lumaGain2", "lumaGain4"}
		case "word-widened-mix":
			profiles = []string{"plain", "native", "polyfill", "control", "hand", "auto"}
			kernels = []string{"pcmMix", "pcmSubtractClipped", "overlayLuma", "subtractLuma"}
		case "cross-sign-saturation":
			profiles = []string{"plain", "control", "hand", "auto", "polyfill", "swar-control", "swar"}
			kernels = []string{"mixUnsignedLevel", "subtractUnsignedFloor", "positivePcmDelta", "signedLumaDelta",
				"subtractCenteredLuma", "addLumaClipped", "clampLumaAboveFloor"}
		case "unsigned-clamps":
			profiles = []string{"plain", "control", "hand", "auto", "polyfill", "swar-control", "swar"}
			kernels = []string{"applyLumaOffset", "removeLumaOffset", "combineLumaResiduals",
				"mixOffsetPcm", "removePcmBias", "combinePcmResiduals"}
		case "portable-saturation":
			profiles = []string{"plain", "polyfill", "control", "narrow", "swar"}
			kernels = []string{"mixUnsignedLevel", "subtractUnsignedFloor", "positivePcmDelta", "signedLumaDelta",
				"subtractCenteredLuma", "addLumaClipped", "clampLumaAboveFloor", "applyLumaOffset", "removeLumaOffset",
				"combineLumaResiduals", "mixOffsetPcm", "removePcmBias", "combinePcmResiduals", "pcmMix",
				"pcmSubtractClipped", "overlayLuma", "subtractLuma", "mix16", "difference16", "mix8", "difference8"}
		case "word-residuals", "word-residuals-select":
			profiles = []string{"plain", "polyfill", "control", "hand", "auto"}
			kernels = []string{"residualU8", "residualI8", "residualU16", "residualI16"}
			if suite == "word-residuals-select" {
				profiles = append(profiles, "native")
				kernels = append(kernels, "residualU32", "residualI32")
			}
		case "word-predicate-maps":
			profiles = []string{"plain", "polyfill", "control", "auto", "native-control", "native", "hand"}
			kernels = []string{"shadowBlend", "lowerEnvelope", "floorDepth", "changedCounters"}
		case "word-positive-deltas":
			profiles = []string{"plain", "polyfill", "control", "auto", "native-control", "native", "hand"}
			kernels = []string{"brightening", "increasedCounters", "positivePcm", "signedDelta"}
		case "word-predicate-maps-shipped":
			profiles = []string{"plain", "shipped", "auto"}
			kernels = []string{"shadowBlend", "lowerEnvelope", "floorDepth", "changedCounters"}
		case "word-positive-deltas-shipped":
			profiles = []string{"plain", "shipped", "auto"}
			kernels = []string{"brightening", "increasedCounters", "positivePcm", "signedDelta"}
		case "channel-bias":
			profiles = []string{"plain", "native-control", "native", "hand"}
			kernels = []string{"tint", "colorKnee", "stereoOffset", "stereoLimiter"}
		case "channel-threshold":
			profiles = []string{"plain", "native-control", "native", "hand"}
			kernels = []string{"highlights", "maskedColor", "quietStereo", "headroom"}
		case "channel-label":
			profiles = []string{"plain", "polyfill", "control", "auto", "native", "hand"}
			kernels = []string{"calibratedColor", "pcmLabels"}
		case "generic-unsigned":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"genericByteDelta", "genericPCMResidual", "genericTagMask", "genericFingerprint"}
		case "generic-ordered":
			profiles = []string{"plain", "control", "hand", "auto", "native"}
			kernels = []string{"orderedPixelGate", "orderedDepthLimit", "orderedRecordRange", "orderedSensorAlarm"}
		case "generic-bitmasks":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"utfWidthBits", "jsonEscapeBits", "changedFlagBits", "sharedFlagBits"}
		case "raster-comparison":
			profiles = []string{"plain", "hand", "auto", "polyfill", "swar", "gp-extract", "gp-load", "sparse"}
			kernels = []string{"compareRaster"}
		case "raster-auto-mixed":
			profiles = []string{"plain", "hand", "auto", "gp-load", "auto-mixed"}
			kernels = []string{"compareRaster"}
		case "raster-auto-early":
			profiles = []string{"plain", "hand", "auto", "auto-mixed", "auto-early", "auto-early-single"}
			kernels = []string{"compareRaster"}
		case "raster-auto-batch":
			profiles = []string{"plain", "hand", "auto", "auto-mixed", "gp-batch", "auto-batch"}
			kernels = []string{"compareRaster"}
		case "image-moments":
			profiles = []string{"plain", "auto", "polyfill", "swar", "packed", "inline"}
			kernels = []string{"imageMoments"}
		case "word-midpoints":
			profiles = []string{"plain", "polyfill", "control", "hand", "auto"}
			kernels = []string{"blend8", "blend16", "pcmMidpoint8", "pcmMidpoint16"}
		case "paired-signs":
			profiles = []string{"plain", "control", "hand", "narrow", "shuffle", "mixed"}
			kernels = []string{"depthFloor", "pcmNoiseGate", "pcmMixSign", "residual32Sign"}
		case "sum-thresholds":
			profiles = []string{"plain", "polyfill", "control", "hand", "auto"}
			kernels = []string{"lumaMidpoint", "lumaHighlights", "depthShadows", "activeOverlay", "lumaResidual", "pcmMixActivity", "pcmResidualNegative", "pcm8MixNegative"}
		case "word-predicate-counters":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"countLineBreaks", "decrementClippedSamples", "countDifferentInRange", "countUtf8LeadingBytes"}
			scalar = []string{"countUtf8LeadingBytes"}
		case "word-sign-loop":
			profiles = []string{"plain", "control", "hand", "lanes", "end"}
			kernels = []string{"negativePcm32", "clippedFloat32"}
			scalar = kernels
		case "word-popcount-shuffle":
			profiles = []string{"plain", "control", "hand", "auto", "shuffle"}
			kernels = []string{"bitmapCardinality", "bitmapIntersection", "hammingDistance"}
		case "word-grouped-popcount":
			profiles = []string{"plain", "direct", "control", "hand", "auto"}
			kernels = []string{"bitmapCardinality", "bitmapIntersection", "hammingDistance"}
		case "word-wide-popcount", "word-wide-popcount-schedule":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"bitmapCardinality", "bitmapIntersection", "hammingDistance"}
		case "word-constant-byte-pairs":
			profiles = []string{"plain", "direct", "control", "hand", "auto"}
			kernels = []string{"stereoSum", "stereoMidSide", "interpolateLuma"}
		case "constant-halfword-dots", "biased-halfword-dots":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"stereoMid", "stereoSide", "colorMix", "fullNegative"}
		case "narrow-words":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"clipPcm", "clipColor", "pcmShift16", "stereoRound"}
		case "q15-words":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"windowPositive", "windowNegative", "phaseReverse", "mixWindow"}
		case "q15-stereo":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"stereoGain", "stereoPan", "stereoPhase", "stereoMix"}
		case "widened-arithmetic":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"pcmProducts", "phaseProducts", "lumaPairSums", "stereoPairSums"}
		case "widened-paired-products":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"stereoProducts", "lumaWeightedPairs", "complexPower"}
		case "widened-coefficients":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"pcmGains", "phaseScale", "coordinateScale", "sequenceScale"}
		case "weighted-average":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"lumaBlendQuarter", "lumaBlendQuarter16"}
		case "quarter-swar":
			profiles = []string{"plain", "native", "polyfill", "control", "hand", "auto", "multiply"}
			kernels = []string{"lumaBlendQuarter", "lumaBlendQuarter16"}
		case "quarter-pipeline":
			profiles = []string{"plain", "native", "simd", "mixed2", "mixed4"}
			kernels = []string{"lumaBlendQuarter", "lumaBlendQuarter16"}
		case "quarter-x64-pipeline":
			profiles = []string{"plain", "native", "simd", "mixed2", "mixed4", "previous"}
			kernels = []string{"lumaBlendQuarter", "lumaBlendQuarter16"}
		case "box-average":
			profiles = []string{"plain", "simd", "word", "mixed", "control", "auto"}
			kernels = []string{"boxBlur8", "boxBlur16"}
		case "box-rolling":
			profiles = []string{"plain", "simd", "auto", "roll2", "roll4"}
			kernels = []string{"boxBlur8", "boxBlur16"}
		case "box-rolling-x64":
			profiles = []string{"plain", "simd", "auto", "roll2", "roll4", "baseline"}
			kernels = []string{"boxBlur8", "boxBlur16"}
		case "widened-words":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"lumaPairs", "gradientPairs", "colorPairs", "stereoPairs"}
		case "signed-uniform-saturation":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"raiseBlackLevel", "lowerBlackLevel", "removePcmBias", "restorePcmBias"}
		case "uniform-clamp-levels":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"clipLuma", "clipSignedPixels", "limitPcm", "clipSensorLevels"}
		case "clamp-stream":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"clipLuma", "clipSignedPixels", "limitPcm", "clipSensorLevels", "clipCameraChannels", "limitPcmChannels"}
		case "reverse-bulk", "reverse-word-bulk":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"copyBack", "copyBackCount", "copyBackEnds", "fillBack"}
		case "pattern-fill", "word-pattern-fill":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"rgbaFill", "audioPattern", "repeatRecord", "repeatRecordBack"}
		case "arm64-chacha":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"chachaBlocks"}
		case "chacha-rounds":
			profiles = []string{"plain", "control", "auto", "hand", "two"}
			kernels = []string{"chachaBlocks"}
		case "chacha-interleave":
			profiles = []string{"plain", "control", "two", "interleave"}
			kernels = []string{"chachaBlocks"}
		case "chacha-widths":
			profiles = []string{"plain", "interleave", "blocks3", "blocks4", "blocks2x2", "blocks4x2", "transpose", "transpose2", "hand4", "hand4x2"}
			kernels = []string{"chachaBlocks"}
		case "chacha-transpose":
			profiles = []string{"plain", "interleave", "hand", "preferred"}
			kernels = []string{"chachaBlocks"}
		case "map-reduction", "map-reduction4":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"pcmMixPeak", "lumaBlendSum", "floatBlendSum"}
		case "map-statistics", "map-statistics-packed":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"pcmStatistics", "lumaStatistics", "floatStatistics"}
		case "map-masked":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"maskedLuma", "maskedPcm"}
		case "map-channel-chain":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"cameraToOpaqueArgb", "stereoToOffsetBinary", "inverseAlphaPreview"}
		case "map-word-uniform":
			profiles = []string{"control", "extrema", "saturation", "auto"}
			kernels = []string{"pcmMixChain", "lumaMaskChain", "floatBlendChain"}
		case "map-prefix":
			profiles = []string{"plain", "hand", "control", "ordered", "grouped"}
			kernels = []string{"prefixLuma", "prefixPcm", "prefixGainBias"}
		case "map-prefix-chain":
			profiles = []string{"plain", "hand", "control", "ordered", "grouped"}
			kernels = []string{"prefixLumaChain", "prefixPcmChain"}
		case "map-fusion", "map-fusion-hand4", "map-chain", "map-chain-hand4", "map-clamp", "map-clamp-hand4":
			profiles = []string{"plain", "hand", "control", "auto"}
			if suite == "map-fusion-hand4" || suite == "map-chain-hand4" || suite == "map-clamp-hand4" {
				profiles = []string{"hand4", "auto"}
			}
			kernels = []string{"pcmLimit", "lumaThreshold", "floatGainBias"}
			if mapChain {
				kernels = []string{"pcmMixChain", "lumaMaskChain", "floatBlendChain"}
				if suite == "map-chain" {
					profiles = []string{"plain", "hand", "control", "prior", "auto"}
				}
				if suite == "map-clamp" {
					profiles = []string{"plain", "control", "auto"}
				}
			}
		case "broadcast-multiply", "broadcast-multiply-before-residual":
			profiles = []string{"native", "0", "1", "affine"}
			if suite == "broadcast-multiply" {
				profiles = append(profiles, "residual")
			}
			kernels = []string{"pcmGain", "colorResidual", "pcmBias"}
		case "broadcast-multiply-shifts":
			profiles = []string{"native", "polyfill", "unfused", "fused"}
			kernels = []string{"gainShift", "residualShift", "gainShiftLeft"}
		case "packed-saturation", "packed-saturation-experiments":
			profiles = []string{"plain", "control", "mask", "subtract", "predicted", "auto", "branch"}
			if suite == "packed-saturation-experiments" {
				profiles = append(profiles, "split", "store")
			}
			kernels = []string{"mix16", "difference16", "mix8", "difference8"}
		case "horizontal-extrema", "horizontal-extrema-swar":
			profiles = []string{"plain", "control", "hand", "one", "two", "four"}
			if suite == "horizontal-extrema-swar" {
				profiles = []string{"plain", "simd", "control", "hand", "packed", "banks", "scalar32", "direct", "direct32"}
			}
			kernels = []string{"minimumDepth", "pcmPeak", "maximumLuma"}
		case "packed-saturation-stream", "packed-saturation-adaptive", "packed-saturation-units", "packed-saturation-mantissa", "packed-saturation-indexed-x64", "packed-saturation-native-indexed", "packed-saturation-split", "packed-saturation-multiply-mask":
			profiles = []string{"plain", "control", "predicted", "pair", "quad", "carry", "always"}
			if suite == "packed-saturation-adaptive" {
				profiles = []string{"plain", "control", "adaptive"}
			}
			if suite == "packed-saturation-units" {
				profiles = []string{"plain", "control", "vector", "bound", "hybrid", "wago-adaptive"}
			}
			if suite == "packed-saturation-mantissa" {
				profiles = []string{"plain", "control", "bound", "hybrid", "mantissa"}
			}
			if suite == "packed-saturation-split" {
				profiles = []string{"plain", "control", "split-word", "split-staged"}
			}
			if suite == "packed-saturation-multiply-mask" {
				profiles = []string{"plain", "control", "bound", "multiply-mask", "multiply-mask-wide", "multiply-mask-word"}
			}
			if suite == "packed-saturation-indexed-x64" {
				profiles = []string{"plain", "control", "ordered", "bound", "staged"}
			}
			if suite == "packed-saturation-native-indexed" {
				profiles = []string{"plain", "control", "cursor", "compact", "staged", "pipeline"}
			}
			kernels = []string{"mix16", "difference16", "mix8", "difference8"}
		case "packed-saturation-unsigned":
			profiles = []string{"plain", "control", "word", "pair"}
			kernels = []string{"mix16", "difference16", "mix8", "difference8"}
		case "float-formats":
			profiles = []string{"plain", "simd"}
			kernels = []string{"fp4Dot", "fp4Decode", "bf16Decode", "bf16Encode", "fp32Dot", "fp64Dot"}
		case "float-formats-strict-dot", "float-formats-native-strict-dot":
			profiles = []string{"plain", "control", "hand", "one", "two", "four"}
			if suite == "float-formats-native-strict-dot" {
				profiles = []string{"plain", "control", "hand", "ordered4", "staged2", "staged4", "staged8"}
			}
			kernels = []string{"fp32Dot", "fp64Dot"}
		case "float-formats-swar":
			profiles = []string{"prior", "swar"}
			kernels = []string{"fp4Decode", "bf16Decode"}
		case "float-formats-decode-schedules":
			profiles = []string{"control", "upper", "narrow", "combined"}
			kernels = []string{"fp4Decode", "bf16Decode"}
		case "float-formats-dot":
			profiles = []string{"prior", "packed"}
			kernels = []string{"e2m3Dot", "e3m2Dot", "e4m3Dot", "e5m2Dot", "fp16Dot", "bf16Dot"}
		case "float-formats-fp16-encode":
			profiles = []string{"prior", "packed"}
			kernels = []string{"fp16Encode"}
		case "float-formats-scale-chains":
			profiles = []string{"plain", "native-control", "hand", "tile2", "tile4", "tile8", "control", "word"}
			kernels = []string{"audioCalibration", "temporaryAttenuation", "invertedEnvelope", "scientificGain"}
		case "qword-products":
			profiles = []string{"plain", "native", "hand", "gp", "mixed"}
			kernels = []string{"pcgAdvance", "recordTags", "channelProducts", "weightedAccumulate"}
		case "qword-constants", "qword-constants-order":
			profiles = []string{"plain", "control", "hand", "sparse", "narrow", "auto"}
			if suite == "qword-constants-order" {
				profiles = []string{"plain", "hand", "late", "early", "early-all"}
			}
			kernels = []string{"polynomialStep", "rowOffset", "counterHash", "generatorStep"}
		case "affine-products":
			profiles = []string{"plain", "control", "hand", "factored", "mixed"}
			kernels = []string{"counterMerge", "counterResidual", "sensorSum", "pcmDifference"}
		case "integer-fir", "integer-fir-dot":
			profiles = []string{"plain", "control", "hand", "auto", "roll2", "roll4"}
			if suite == "integer-fir-dot" {
				profiles = []string{"plain", "control", "hand", "zip2", "zip4", "split2", "split4"}
			}
			kernels = []string{"smoothPcm", "slopePcm", "channelFir"}
		case "integer-fir-sparse":
			profiles = []string{"plain", "control", "hand", "roll2", "roll4"}
			kernels = []string{"sparseEchoPcm", "dilatedChannels"}
		case "integer-fir-portable":
			profiles = []string{"plain", "control", "hand", "roll2", "roll4"}
			kernels = []string{"smoothPcm", "slopePcm", "channelFir", "sparseEchoPcm", "dilatedChannels"}
		case "integer-fir-in-place":
			profiles = []string{"plain", "control", "hand", "roll2", "roll4"}
			kernels = []string{"channelFir", "dilatedChannels"}
		case "affine-products-portable":
			profiles = []string{"plain", "polyfill", "word-control", "word-factored"}
			kernels = []string{"counterMerge", "counterResidual", "sensorSum", "pcmDifference"}
		case "affine-products-unboxed":
			profiles = []string{"plain", "word-boxed", "word-control", "word-factored"}
			kernels = []string{"counterMerge", "counterResidual", "sensorSum", "pcmDifference"}
		case "native-wide-stream":
			profiles = []string{"plain", "hand", "control", "width32", "width64", "span", "span-memory", "span-memory256"}
			if runtime.GOARCH == "arm64" {
				profiles = []string{"plain", "hand", "control", "span", "span-memory", "span-memory256"}
				if os.Args[3] == "check" {
					profiles = append(profiles, "span-auto")
				}
			}
			kernels = []string{"pcmMix", "pcmResidual", "pcmMagnitude", "lumaBlend", "morphologyHorizontalMax", "bitmapDifference", "raidParity"}
		case "integer-affine-scale-chains":
			profiles = []string{"plain", "native-control", "native", "hand", "polyfill", "word-control", "word", "word-hand"}
			kernels = []string{"pcgAdvance", "lcgAdvance", "encoderPhase", "channelPhase"}
		case "float-formats-adaptive-scale-chains":
			profiles = []string{"plain", "native-control", "tile8", "probe8", "adaptive8"}
			kernels = []string{"audioCalibration", "temporaryAttenuation", "invertedEnvelope", "scientificGain"}
		case "float-formats-fp32-scale":
			profiles = []string{"plain", "control", "hand", "bucket", "probe", "sample"}
			kernels = []string{"audioGain", "hdrAttenuation", "normalizePower"}
		case "float-formats-native-fp32-scale":
			profiles = []string{"simd", "mixed"}
			kernels = []string{"audioGain", "rectifiedGain"}
		case "float-formats-sign":
			profiles = []string{"simd", "control", "fused"}
			kernels = []string{"audioEnvelope", "negativeMagnitude64", "rectifiedGain", "invertAndAttenuate"}
		case "float-formats-quantize":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"imageBytes", "normalizedBytes", "depthU16"}
		case "quantize-pack":
			profiles = []string{"plain", "control", "hand", "bits", "relaxed"}
			kernels = []string{"imageBytes", "normalizedBytes", "depthU16"}
		case "quantize-pack-signed":
			profiles = []string{"plain", "control", "hand", "bits", "relaxed", "int-clamp"}
			kernels = []string{"signedImageBytes", "audioPCM8", "audioPCM16"}
		case "float-formats-quantize-signed":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"signedImageBytes", "audioPCM8", "audioPCM16"}
		case "float-formats-quantize-words":
			profiles = []string{"plain", "native", "polyfill", "control", "hand", "auto"}
			kernels = []string{"audioPCM16", "lumaBytes", "depthU16"}
		case "float-formats-quantize-word-meter":
			profiles = []string{"plain", "native", "control", "hand", "popcnt", "pair", "auto"}
			kernels = []string{"pcmWordMeter", "lumaWordMeter"}
		case "float-formats-bf16-encode":
			profiles = []string{"scalar", "swar", "carry", "simd", "mixed", "shuffle"}
			kernels = []string{"bf16Encode"}
		case "float-formats-fp16":
			profiles = []string{"prior", "packed"}
			kernels = []string{"fp16Decode", "fp16Dot"}
		case "float-formats-dot-lookup":
			profiles = []string{"prior", "packed"}
			kernels = []string{"e2m3Dot", "e3m2Dot", "e4m3Dot", "e5m2Dot", "bf16Dot"}
		case "float-formats-mx-lookup":
			profiles = []string{"prior", "packed"}
			kernels = []string{"mxFp8Dot", "mxMixedDot"}
		case "float-formats-convert":
			profiles = []string{"prior", "packed"}
			kernels = []string{"fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode",
				"e2m3Decode", "e3m2Decode", "e4m3Decode", "e5m2Decode", "fp16Decode"}
		case "uniform-mask-equal-residuals", "uniform-mask-mixed-residuals", "uniform-mask-saturated-residuals":
			profiles = []string{"plain", "control", "runs"}
			if suite == "uniform-mask-mixed-residuals" {
				profiles = []string{"plain", "native", "runs", "mixed"}
			} else if suite == "uniform-mask-saturated-residuals" {
				profiles = []string{"plain", "control", "prior", "runs"}
			}
			kernels = []string{"pcmResidual", "pcmClippedResidual", "byteResidual", "xorResidual"}
		case "uniform-mask-streams", "uniform-mask-outline", "uniform-mask-probes", "uniform-mask-absorbing", "uniform-mask-split", "uniform-mask-fills", "uniform-mask-fill-split":
			profiles = []string{"plain", "control", "simd", "mixed"}
			if suite == "uniform-mask-outline" {
				profiles = []string{"plain", "control", "outline"}
			} else if suite == "uniform-mask-probes" {
				profiles = []string{"plain", "control", "outline", "gate", "either"}
			} else if suite == "uniform-mask-absorbing" {
				profiles = []string{"plain", "control", "outline", "absorbing"}
			} else if suite == "uniform-mask-split" {
				profiles = []string{"plain", "control", "absorbing", "split"}
			} else if suite == "uniform-mask-fills" {
				profiles = []string{"plain", "control", "split", "fill-dispatch"}
			} else if suite == "uniform-mask-fill-split" {
				profiles = []string{"plain", "control", "split", "fill-dispatch", "fill-split"}
			}
			kernels = []string{"bitmapIntersection", "bitmapUnion", "bitmapDifference", "selectBytes", "minBytes", "maxWords", "multiplyWords"}
		case "float-formats-round-grid", "float-formats-capped-grid":
			profiles = []string{"plain", "control", "hand", "shift", "mul"}
			if os.Args[5] == "float-formats-capped-grid" {
				profiles = []string{"plain", "control", "hand", "cap-bits", "cap-mul"}
			}
			kernels = []string{"fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode"}
		case "float-formats-nan-masks", "float-formats-nan-locals":
			profiles = []string{"plain", "control", "signed", "float", "bias"}
			if os.Args[5] == "float-formats-nan-locals" {
				profiles = []string{"plain", "control", "hand", "local", "auto"}
			}
			kernels = []string{"fp4Encode", "e2m3Encode", "e3m2Encode", "e4m3Encode", "e5m2Encode", "fp16Encode", "bf16Encode"}
		case "float-formats-lookup":
			profiles = []string{"prior", "packed"}
			kernels = []string{"e2m3Decode", "e3m2Decode", "e4m3Decode", "e5m2Decode"}
		case "float-formats-pair-lookup", "float-formats-pair-lookup-default", "float-formats-pair-lookup-signed", "float-formats-pair-lookup-signed-padded", "float-formats-pair-lookup-x64":
			profiles = []string{"prior", "packed"}
			switch os.Args[5] {
			case "float-formats-pair-lookup-default":
				profiles[1] = "default"
			case "float-formats-pair-lookup-signed", "float-formats-pair-lookup-signed-padded":
				profiles = []string{"fp4", strings.TrimPrefix(os.Args[5], "float-formats-pair-lookup-")}
			case "float-formats-pair-lookup-x64":
				profiles = []string{"plain", "native", "grouped", "integer", "prior", "fp4", "packed", "signed", "signed-padded"}
			}
			kernels = []string{"fp4Decode", "e2m3Decode", "e3m2Decode", "e4m3Decode", "e5m2Decode"}
		case "float-formats-compact-dots":
			profiles = []string{"prior", "packed"}
			kernels = []string{"e2m3Dot", "e3m2Dot", "e4m3Dot", "mxFp8Dot", "mxMixedDot", "mxFp6Fp8Dot", "mxFp4Fp6Dot"}
		case "float-formats-prepared-compact":
			profiles = []string{"prior", "packed"}
			kernels = []string{"e2m3Dot", "e3m2Dot", "e4m3Dot", "mxFp8Dot", "mxMixedDot", "mxFp6Fp8Dot", "mxFp4Fp6Dot",
				"e5m2Dot", "e2m3Decode", "e3m2Decode", "e4m3Decode", "e5m2Decode"}
		case "float-formats-fp8-convert":
			profiles = []string{"prior", "packed"}
			kernels = []string{"f16ToE4M3", "f16ToE5M2", "bf16ToE4M3", "bf16ToE5M2"}
		case "float-formats-half-e5m2", "float-formats-half-e5m2-auto":
			profiles = []string{"plain", "scalar", "words", "mixed", "signed"}
			if os.Args[5] == "float-formats-half-e5m2-auto" {
				profiles = []string{"plain", "auto"}
			}
			kernels = []string{"f16ToE5M2", "f16ToE5M2Unsaturated"}
		case "lane-comparisons":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"halfRange", "supplementaryRange", "pcmNonnegative"}
		case "float-formats-fp4-dot":
			profiles = []string{"prior", "packed"}
			kernels = []string{"fp4Dot", "mxFp4Dot"}
		case "float-formats-mx-encode":
			profiles = []string{"prior", "packed"}
			kernels = []string{"mxFp4Encode", "mxE2M3Encode", "mxE3M2Encode", "mxE4M3Encode", "mxE5M2Encode"}
		case "float-formats-mx-decode":
			profiles = []string{"prior", "packed"}
			kernels = []string{"mxFp4Decode", "mxE2M3Decode", "mxE3M2Decode", "mxE4M3Decode", "mxE5M2Decode"}
		case "float-formats-mx":
			profiles = []string{"plain", "simd"}
			kernels = []string{"mxFp4Dot", "mxFp8Dot", "mxMixedDot", "mxFp4Encode", "mxFp4Decode"}
		case "xxh-stripe":
			profiles = []string{"bench-plain", "bench-control", "bench-hand", "bench-preload", "bench-unroll2", "bench-unroll4", "bench-premultiply", "bench-gp-vector-load", "bench-auto", "bench-auto4"}
			kernels = []string{"xxh64"}
			scalar = kernels
		case "xxh-pipeline":
			profiles = []string{"bench-plain", "bench-control", "bench-hand", "bench-auto2", "bench-auto4",
				"bench-early2", "bench-early4", "bench-mixed2", "bench-mixed4"}
			kernels = []string{"xxh64"}
			scalar = kernels
		case "xxh-signal-tags":
			profiles = []string{"bench-plain", "bench-control", "bench-hand", "bench-auto"}
			kernels = []string{"stereoSampleTag", "multichannelSampleTag"}
			scalar = kernels
		case "xxh-fallback-rotate":
			profiles = []string{"bench-plain", "bench-control", "bench-hand", "bench-auto"}
			kernels = []string{"xxh64"}
			scalar = kernels
		case "xxh-fallback":
			profiles = []string{"bench-plain", "bench-polyfill", "bench-control", "bench-hand", "bench-auto", "bench-private"}
			kernels = []string{"xxh64"}
			scalar = kernels
		case "rotate-chains":
			profiles = []string{"plain", "control", "mixed", "gp", "hand", "auto"}
			kernels = []string{"rotateMix", "hashRounds", "rotateScramble"}
		case "rotate-memory":
			profiles = []string{"plain", "control", "mixed", "gp", "hand", "auto", "gp-load", "gp-store", "gp-both"}
			kernels = []string{"rotateMix", "hashRounds", "rotateScramble"}
		case "rotate-pipeline":
			profiles = []string{"plain", "hand", "auto", "mixed", "serial4", "serial8", "pipeline4", "pipeline8"}
			kernels = []string{"rotateMix", "hashRounds", "rotateScramble"}
		case "packed-lane-sentinel":
			profiles = []string{"plain", "control", "mask", "hand", "packed"}
			kernels = []string{"stringEvents", "lineBreaks"}
			scalar = kernels
		case "saturating-gain":
			profiles = []string{"plain", "control", "auto", "hand", "hand-auto"}
			kernels = []string{"pcmGain2", "pcmGain4", "lumaGain3", "pcmInvertGain2"}
		case "conditional-gates":
			profiles = []string{"plain", "swar-control", "swar"}
			kernels = []string{"lumaGate", "pcmGate", "lumaLocal", "pcmLocal"}
		case "difference-gates":
			profiles = []string{"plain", "hand", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"lumaIncrease", "signedPixelMatch", "pcmFalling", "depthAtMost"}
		case "clip-gates":
			profiles = []string{"plain", "hand", "control", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"highlightClip", "shadowClip", "negativeClip", "depthMarker", "exposureRail", "pcmUnclipped"}
		case "narrow-masks":
			profiles = []string{"plain", "hand", "control", "fold", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"lumaHighlights", "pcmFloorMask", "pcmHigherMask", "colorKeyMask"}
		case "extended-narrow-masks":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"pcmChannelLimits", "pixelKeys", "signedPixelFlags", "pcmMixedGate", "lumaMixedGate"}
		case "captured-shifts":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"pcmMixedGate", "lumaMixedGate"}
		case "packed-limits", "native-float-pairs":
			profiles = []string{"plain", "control", "auto"}
			if suite == "native-float-pairs" {
				profiles = []string{"plain", "control", "hand", "auto"}
			}
			kernels = []string{"pcmChannelLimits", "pixelKeys", "signedPixelFlags"}
		case "quantize-affine":
			profiles = []string{"plain", "hand", "control", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"lumaAffine", "depthAffine", "audioAffine"}
		case "saturated-threshold":
			profiles = []string{"plain", "hand", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"highlightMask", "shadowMask", "pcmGate", "pcmFloor"}
		case "saturated-bias":
			profiles = []string{"plain", "hand", "control", "native", "swar-control", "swar-hand", "swar"}
			kernels = []string{"exposureBias", "blackLevel", "pcmOffset", "pcmDcRecovery"}
		case "saturated-bias-map":
			profiles = []string{"plain", "hand", "native", "swar-control", "swar-hand", "swar", "swar-one"}
			kernels = []string{"exposureBias", "blackLevel", "pcmOffset", "pcmDcRecovery"}
		case "threshold-meter":
			profiles = []string{"plain", "hand", "control", "simd", "mixed"}
			kernels = []string{"highlightMeter", "shadowMeter", "pcmGateMeter", "pcmFloorMeter"}
		case "threshold-meter-words":
			profiles = []string{"plain", "hand", "control", "output", "source"}
			kernels = []string{"highlightMeter", "shadowMeter", "pcmGateMeter", "pcmFloorMeter"}
		case "word-shifts":
			profiles = []string{"plain", "polyfill", "control", "hand", "auto"}
			kernels = []string{"pcmGainShift", "rotateByteDelta", "pcmQuantizedResidual"}
		case "range-shifts":
			profiles = []string{"plain", "control", "auto", "hand", "word-control", "word"}
			kernels = []string{"pcmQuantize", "color10Bit", "signedByteMask"}
		case "wrapping-shifts":
			profiles = []string{"plain", "control", "auto", "hand", "hand-auto"}
			kernels = []string{"pcmGainShift", "rotateByteDelta", "pcmQuantizedResidual"}
		case "wrapping-narrow":
			profiles = []string{"plain", "control", "auto", "hand", "hand-auto"}
			kernels = []string{"pcmAffine", "colorPredictor", "coefficientTags"}
		case "word-helpers", "word-helpers-packed":
			profiles = []string{"plain", "swar-0", "swar-1", "hand"}
			kernels = []string{"finalize64", "xorshift64", "fourFinalizers", "fourXorshifts"}
			if suite == "word-helpers-packed" {
				kernels = []string{"fieldDouble", "fourFieldDoubles", "countByteBits"}
			}
		case "bitmap-schedule":
			profiles = []string{"plain", "control", "cursor", "group", "mixed", "words", "wide", "relative"}
			kernels = []string{"raidParity"}
		case "bitwise-groups":
			profiles = []string{"plain", "hand", "control", "mixed2", "mixed4", "mixed8", "gp4", "gp8"}
			kernels = []string{"bitmapDifference", "raidParity", "bitmapSelect"}
		case "native-bitwise":
			profiles = []string{"plain", "hand", "control", "loads2", "loads4", "loads4r", "loads8", "loads8r"}
			kernels = []string{"bitmapDifference", "raidParity", "bitmapSelect"}
		case "bitwise-end-tiles":
			profiles = []string{"plain", "hand", "control", "endtiles4", "endtiles8"}
			kernels = []string{"bitmapDifference", "raidParity", "bitmapSelect"}
		case "bitwise-preset":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"bitmapDifference", "raidParity", "bitmapSelect"}
		case "packed-nibble-lookup":
			profiles = []string{"plain", "hand", "polyfill", "control", "auto"}
			kernels = []string{"hexDigits", "utf8Widths", "nibblePopcounts", "paletteIndices"}
		case "native-nibble-lookup":
			profiles = []string{"plain", "hand", "control", "auto", "arithmetic"}
			kernels = []string{"hexDigits", "utf8Widths", "nibblePopcounts", "paletteIndices", "byteDistance"}
		case "tagged-composed":
			profiles = []string{"plain", "control", "auto", "hand"}
			kernels = []string{"cappedPalette", "opacityPalette", "selectedPalette"}
		case "native-q15":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"variableWindow", "saturatingMix", "stereoGain", "positiveWindow", "reversePhase"}
		case "half-range-windows":
			profiles = []string{"plain", "control", "tile", "sample", "hand"}
			if os.Getenv("AS_SIMD_HALF_RANGE_BANDS") == "1" {
				profiles = []string{"plain", "control", "sample", "band16", "band64", "hand"}
			}
			kernels = []string{"minimum", "maximum", "parity", "minimum5", "maximum7", "signedMaximum7"}
		case "channel-half-range":
			profiles = []string{"plain", "control", "channels", "channels16", "channels64"}
			if os.Getenv("AS_SIMD_CHANNEL_ADAPTIVE") == "1" {
				profiles = []string{"plain", "control", "shipping", "channels-sample"}
			}
			kernels = []string{"rgbDilate", "rgbaErode", "rgbaDilate5", "stereoMin", "stereoPeak"}
		case "bitwise-sparse":
			profiles = []string{"plain", "control", "sparse4", "sparse8"}
			kernels = []string{"raidParity", "clearMask", "setMask"}
		case "bitwise-adaptive":
			profiles = []string{"plain", "control", "adaptive"}
			kernels = []string{"raidParity", "clearMask", "setMask"}
		case "bitwise-resume":
			profiles = []string{"plain", "control", "adaptive", "resume"}
			kernels = []string{"raidParity", "clearMask", "setMask"}
		case "neutral-audio":
			profiles = []string{"plain", "control", "resume"}
			kernels = []string{"pcmMix", "pcmResidual"}
		case "neutral-copy":
			profiles = []string{"plain", "control", "vector", "mixed"}
			kernels = []string{"bitmapDifference", "pcmMix", "pcmResidual", "bitmapUnion"}
		case "neutral-copy-resume":
			profiles = []string{"plain", "control", "vector", "resume", "resume-mixed"}
			kernels = []string{"bitmapDifference", "pcmMix", "pcmResidual", "bitmapUnion"}
		case "neutral-bitmap":
			profiles = []string{"control", "auto"}
			kernels = []string{"bitmapDifference", "setBitmapBits", "toggleBitmapBits"}
		case "neutral-intersection":
			profiles = []string{"control", "auto"}
			kernels = []string{"intersectBitmap"}
		case "fixed-point-maps":
			profiles = []string{"control", "auto"}
			kernels = []string{"pcmMagnitude", "lumaBrightness", "thresholdImage"}
		case "fixed-runs":
			profiles = []string{"plain", "control", "auto"}
			kernels = []string{"pcmMagnitude", "lumaBrightness", "thresholdImage", "depthClamp", "pixelMask", "floatEnvelope"}
		case "stable-average":
			profiles = []string{"control", "equal", "rounded"}
			kernels = []string{"lumaBlend", "blendStable16"}
		case "parity-update":
			profiles = []string{"plain", "hand", "control", "adaptive", "resume", "auto"}
			kernels = []string{"parityUpdate", "parityUpdateLeft"}
		case "parity-alias":
			profiles = []string{"control", "auto"}
			kernels = []string{"parityUpdate", "parityUpdateLeft"}
		case "byte-alignment":
			profiles = []string{"control", "align4", "align8"}
			kernels = []string{"lumaBrightness", "thresholdImage", "lumaBlend", "bitmapDifference"}
		case "lane-alignment":
			profiles = []string{"control", "align4", "align8"}
			kernels = []string{"pcmMix", "pcmResidual", "pcmMagnitude", "vectorGain", "vectorBias", "complexConjugate"}
		case "alignment-anchor":
			profiles = []string{"control", "store4", "load4"}
			kernels = []string{"pcmMix", "pcmResidual", "pcmMagnitude", "vectorGain", "vectorBias", "complexConjugate"}
		case "overlap-streams":
			profiles = []string{"plain", "control", "hand", "auto"}
			kernels = []string{"bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual", "raidParity", "shiftedMask"}
		case "pcm-x64":
			profiles = []string{"plain", "hand", "wago-default", "polyfill", "swar-wago"}
			kernels = []string{"pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"}
		case "repeat-copy":
			profiles = []string{"plain", "control", "auto", "hand", "word-control", "word-auto"}
			kernels = []string{"repeatCursor", "repeatIndexed", "repeatRemaining"}
		case "alignment-in-place", "alignment-selected", "alignment-width":
			profiles = []string{"control", "place4"}
			if alignmentSelected {
				profiles[1] = "current"
			}
			if alignmentWidth {
				profiles = []string{"control", "align1", "align2", "align4"}
			}
			kernels = []string{"bitmapDifference", "complexConjugate", "lumaBlend", "lumaBrightness", "pcmMagnitude",
				"pcmMix", "pcmResidual", "thresholdImage", "vectorBias", "vectorGain"}
		case "word-permutation-stream":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"swapRedBlue", "moveAlphaToEnd", "separateStereoBytes"}
		case "word-cost-sweep":
			profiles = []string{"plain", "control", "trial"}
			kernels = nil
			for _, group := range [][2]int{{5, 7}, {7, 12}, {8, 12}, {10, 16}, {11, 16},
				{13, 8}, {14, 8}, {16, 8}, {17, 8}, {19, 8}, {20, 8}, {22, 8}, {23, 8}} {
				for i := 0; i < group[1]; i++ {
					kernels = append(kernels, fmt.Sprintf("map%02d_%02d", group[0], i))
				}
			}
		case "word-asymmetric-sweep":
			profiles = []string{"plain", "control", "trial"}
			kernels = nil
			for _, cost := range []int{7, 8, 10, 11, 13, 14, 19, 23} {
				for i := 0; i < 4; i++ {
					kernels = append(kernels, fmt.Sprintf("map%02d_%02d", cost, i))
				}
			}
		case "pointwise-binary":
			profiles = []string{"plain", "control", "word"}
			kernels = []string{
				"add_i8", "sub_i8", "add_i16", "sub_i16", "add_i32", "sub_i32",
				"add_sat_i8", "sub_sat_i8", "add_sat_u8", "sub_sat_u8",
				"add_sat_i16", "sub_sat_i16", "add_sat_u16", "sub_sat_u16",
				"avgr_u8", "avgr_u16", "min_i8", "max_i8", "min_u8", "max_u8",
				"min_i16", "max_i16", "min_u16", "max_u16", "andnot", "xor",
			}
		case "pointwise-xor":
			profiles = []string{"control", "word"}
			kernels = []string{"xor3"}
		case "pointwise-logic":
			profiles = []string{"control", "word"}
			kernels = []string{"xor3", "or3", "and3", "and_or", "xor_or", "andnot_xor", "bitselect"}
		case "cheap-scanners":
			profiles = []string{"portable", "auto"}
			kernels = []string{"asciiBytes", "highBytes", "zeroBytes"}
			scalar = kernels
		case "word-indexed-stream":
			profiles = []string{"plain", "hand", "control", "auto"}
			kernels = []string{"pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias"}
			if os.Getenv("AS_SIMD_INDEXED_NATIVE") == "1" {
				kernels = append(kernels, "pcmMix", "bitmapDifference", "raidParity")
			}
		case "cohort", "current-cohort", "end-tiles-cohort", "word-scratch-cohort", "word-unary-stream", "word-cursor-layout", "stream-sweep", "stream-pairs", "stream-outlined", "stream-pipeline", "stream-pipeline-compact", "stream-tiles", "stream-tile-preset", "word-captures", "word-capture-stages", "word-lane-algebra", "wago-width", "wago-width-gated", "native-windows", "arm64-streams", "arm64-unary", "arm64-swizzle", "arm64-memory", "swar-byte-counts", "byte-reduction", "byte-batches", "byte-batches-compact", "byte-batches-cursor", "byte-batches-banks", "batch-single", "batch-single-refine":
			profiles = []string{"plain", "hand", "portable", "x64", "wago"}
			if suite == "current-cohort" {
				optimized := "wago"
				if os.Getenv("AS_SIMD_COHORT_PORTABLE") == "1" {
					optimized = "portable"
				}
				swarOnly := os.Getenv("AS_SIMD_COHORT_SWAR_ONLY") == "1"
				if swarOnly {
					profiles = []string{"polyfill", "swar-" + optimized}
				} else {
					profiles = []string{"plain", "hand", optimized}
					if os.Getenv("AS_SIMD_COHORT_SWAR") == "1" {
						profiles = append(profiles, "polyfill", "swar-"+optimized)
					}
				}
				if extra := os.Getenv("AS_SIMD_COHORT_ALTERNATIVES"); extra != "" {
					for _, profile := range strings.Split(extra, ",") {
						if profile == "" || strings.Trim(profile, "abcdefghijklmnopqrstuvwxyz0123456789-") != "" ||
							slices.Contains(profiles, profile) {
							panic("invalid or duplicate cohort profile " + profile)
						}
						profiles = append(profiles, profile)
					}
				}
			}
			if suite == "word-scratch-cohort" {
				profiles = []string{"plain", "control", "local", "private", "default"}
			}
			if suite == "end-tiles-cohort" {
				profiles = []string{"plain", "hand", "control", "endtiles4", "paired4", "auto"}
			}
			if suite == "word-cursor-layout" {
				profiles = []string{"plain", "hand", "control", "forward", "end", "relative"}
				if os.Getenv("AS_SIMD_WORD_CURSOR_SWEEP") == "maps" {
					profiles = []string{"plain", "hand", "control", "word", "tile"}
				}
				if os.Getenv("AS_SIMD_WORD_CURSOR_SWEEP") == "portable" {
					profiles = []string{"plain", "control", "word", "tile", "forward", "end"}
					kernels = []string{"bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual", "raidParity"}
				}
			}
			if suite == "word-unary-stream" {
				profiles = []string{"plain", "hand", "control", "auto"}
			}
			if suite == "native-windows" || suite == "stream-tile-preset" || armStreams {
				profiles = []string{"plain", "hand", "control", "auto"}
			}
			if swarByteCounts {
				profiles = []string{"plain", "hand", "control", "prior", "value", "auto"}
			}
			if suite == "byte-reduction" {
				profiles = []string{"ordinary", "multiply"}
			}
			if suite == "byte-batches" {
				profiles = []string{"ordinary", "batch", "batch4"}
			}
			if suite == "byte-batches-compact" {
				profiles = []string{"ordinary", "compact", "compact2", "compact4"}
			}
			if suite == "byte-batches-cursor" {
				profiles = []string{"ordinary", "cursor4", "cursor-compact4"}
			}
			if suite == "byte-batches-banks" {
				profiles = []string{"ordinary", "banks2", "banks4"}
			}
			if suite == "batch-single" {
				profiles = []string{"plain", "hand", "hand-batch", "control", "lanes2", "lanes4", "lanes8"}
			}
			if suite == "batch-single-refine" {
				profiles = []string{"plain", "control", "simple", "compare"}
			}
			if suite == "stream-sweep" {
				profiles = []string{"plain", "hand", "x64", "groups", "end4", "factor8", "end8", "factor16"}
			}
			if suite == "stream-tiles" {
				profiles = []string{"plain", "hand", "control", "loads8r", "tiles4", "tiles8", "tiles8r"}
			}
			if suite == "stream-pipeline-compact" {
				profiles = []string{"plain", "hand", "control", "pipeline4", "pipeline4c"}
			}
			if suite == "stream-outlined" {
				profiles = []string{"control", "outline"}
			}
			if suite == "stream-pipeline" {
				profiles = []string{"plain", "hand", "control", "tiles4", "tiles8r", "pipeline4", "pipeline8r"}
			}
			if suite == "stream-pairs" {
				profiles = []string{"plain", "hand", "control", "pairs4", "pairs8", "pairs8r", "pairs4m"}
			}
			if suite == "word-captures" {
				profiles = []string{"plain", "hand", "control", "captures", "lanes", "wide", "full"}
			}
			if suite == "word-capture-stages" {
				profiles = []string{"plain", "hand", "control", "captures", "stages"}
			}
			if suite == "word-lane-algebra" {
				profiles = []string{"plain", "hand", "control", "core", "compare", "all"}
			}
			if suite == "wago-width" || suite == "wago-width-gated" {
				widthSweep = true
				profiles = []string{"plain", "hand", "wago", "wago-wide"}
				if suite == "wago-width-gated" {
					profiles = append(profiles, "wago-gated")
				}
			}
			if suite != "word-cursor-layout" || os.Getenv("AS_SIMD_WORD_CURSOR_SWEEP") != "portable" {
				scalar = []string{"countEscapes", "csvSpecials", "htmlTextEscapes", "uriUnreserved",
					"hexDigits", "dnaCanonical", "utf8Codepoints", "base64Alphabet",
					"jsonWhitespace", "markdownEmphasisMarkers", "httpHeaderDelimiters"}
				kernels = append(kernels, scalar...)
			}
		default:
			panic("unknown Wago corpus " + suite)
		}
		if value := os.Getenv("AS_SIMD_STREAM_SWEEP_BYTES"); value != "" && (suite == "lane-comparisons" || selectedMaskTests || vectorConcat || baseByteDots || uniformMasks || byteThreshold >= 0 || mapPrefixes || maskedMixer || boxSums || floatGates || overlapStreams || packedMaskStreams || pcmStreams || structuralMask || sparseWordSets || signScan || fullEquality || deltaCount || horizontalExtrema || boxAverage || quarterSwar || orderedStreams || integerAffine || wideStreams || qwordProducts || widenedMix || strings.HasPrefix(suite, "float-formats") || strings.HasPrefix(suite, "packed-saturation-") || suite == "word-midpoints" || suite == "word-predicate-counters" || wordResiduals || wordPredicateMaps || suite == "word-gain" || suite == "word-widened-gain" || suite == "wrapping-shifts" || rangeShifts || suite == "word-shifts" || suite == "saturating-gain" || suite == "conditional-gates" || suite == "difference-gates" || suite == "clip-gates" || suite == "narrow-masks" || suite == "quantize-affine" || suite == "outside-ranges" || suite == "label-threshold" || suite == "json-indent-splats" || suite == "json-indent-union" || suite == "saturated-threshold" || suite == "saturated-bias" || suite == "saturated-bias-map" || suite == "threshold-meter" || suite == "threshold-meter-words" || equalInputMaps || wideSignCounts || mapMasks || alignmentInPlace || alignmentSelected || alignmentWidth || suite == "byte-alignment" || suite == "lane-alignment" || suite == "alignment-anchor" || suite == "stream-ternary-pipeline" || suite == "stream-ternary-tile" || suite == "buffer-addressing-pairs" || suite == "rotate-memory" || suite == "rotate-pipeline" || suite == "packed-lane-sentinel" || suite == "broadcast-multiply-shifts" || suite == "native-shifted-narrow" ||
			raster || genericLanes || suite == "image-moments" || suite == "mixed-two-source" || suite == "mixed-two-source-inputs" || strings.HasPrefix(suite, "pixel-widen") || suite == "current-cohort" || suite == "cheap-scanners" || suite == "end-tiles-cohort" || suite == "word-scratch-cohort" || suite == "word-unary-stream" || suite == "word-cursor-layout" || suite == "word-permutation-stream" || suite == "word-cost-sweep" || suite == "word-asymmetric-sweep" || suite == "pointwise-binary" || suite == "pointwise-xor" || suite == "pointwise-logic" || suite == "word-indexed-stream" || suite == "affine-counts" || suite == "affine-counts-preset" || suite == "buffer-addressing" || suite == "buffer-addressing-auto" || suite == "bitmap-schedule" || suite == "stream-sweep" || suite == "stream-pairs" || suite == "stream-ternary" || suite == "stream-ternary-preset" || suite == "stream-outlined" || suite == "stream-pipeline" || suite == "stream-pipeline-compact" || suite == "stream-tiles" || suite == "stream-tile-preset" || suite == "word-captures" || suite == "word-capture-stages" || suite == "word-lane-algebra" || suite == "native-windows" || hashStripes || suite == "signed-blend" || batchSingle || widthSweep || armStreams || mapFusion || mapChain || mapChannel || mapReduction || chachaSwizzle || bitwiseGroups || taggedComposed || nativeQ15 || quantizePack || halfRangeWindows || swarByteCounts || adlerGroups || byteDots || halfwordDots || flacPack || bulkMemory || bitmapCounts || channelShuffles || nativeMagnitude || textStatistics || mapOutputs || mapJoin || erasure || thresholdWindows || floatReciprocal || morphologyStages || ternaryLogic || fourInputLogic || mixedSeeds || populationStream || scanExtrema || floatStreams || projectedByteSets || wideLaneCounts) {
			var err error
			length, err = strconv.Atoi(value)
			must(err)
			if length < 16 || length > 16*1024*1024 || length%16 != 0 {
				panic("stream sweep size must be a multiple of 16 up to 16 MiB")
			}
			if chachaSwizzle && length%64 != 0 {
				panic("ChaCha20 requires complete 64-byte blocks")
			}
		}
		if widthSweep && length < 65536 {
			kernels = []string{"pcmMix", "lumaBlend"}
		}
		if armStreams && length < 65536 {
			kernels = []string{"pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"}
			if armSwizzle {
				kernels = []string{"packedByteSwap"}
			} else if armUnary {
				kernels = []string{"pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias", "complexConjugate"}
			}
			scalar = nil
		}
	}
	payload, err := os.ReadFile(os.Args[2])
	must(err)
	if utf16Length || jsonStructural {
		length = len(payload)
		if length < 64 || length > 16*1024*1024 || length%2 != 0 {
			panic("UTF-16 length benchmark needs an even-sized input from 64 B to 16 MiB")
		}
	}
	calls := 33554432 / length
	prefixTail := 0
	if mapPrefixes {
		if os.Getenv("AS_SIMD_MAP_PREFIX_LAYOUTS") == "1" {
			profiles = []string{"plain", "hand", "control", "grouped", "indexed", "staged", "staged-carry"}
		} else if os.Getenv("AS_SIMD_MAP_PREFIX_LAYOUTS") == "suffix" {
			profiles = []string{"plain", "hand", "hand-suffix", "staged", "suffix"}
		}
		var err error
		prefixTail, err = strconv.Atoi(os.Getenv("AS_SIMD_MAP_PREFIX_TAIL"))
		if err != nil || prefixTail <= 0 || prefixTail >= length/16 {
			panic("map-prefix requires a positive tail smaller than the vector count")
		}
		calls = 4194304 / length
	}
	if maskedMixer || wordByteDots || vectorConcat || selectedMaskTests {
		calls = 4194304 / length
	}
	if erasureMix {
		calls = 4194304 / length
	}
	if erasurePortable || parityUpdate {
		calls = max(1, 1048576/length)
	}
	if uniformMasks || byteThreshold >= 0 || packedMaskStreams || raster || genericLanes || len(os.Args) == 6 && (os.Args[5] == "image-moments" || os.Args[5] == "float-formats-round-grid" || os.Args[5] == "float-formats-capped-grid" || os.Args[5] == "float-formats-nan-masks" || os.Args[5] == "float-formats-nan-locals" || os.Args[5] == "clamp-stream") {
		calls = max(1, 4194304/length)
	}
	if len(os.Args) == 6 && (strings.HasPrefix(os.Args[5], "float-formats-half-e5m2") || os.Args[5] == "lane-comparisons") {
		calls = 4194304 / length
	}
	if len(os.Args) == 6 && os.Args[5] == "runtime-morphology-swar" {
		calls = max(1, 1048576/length)
	}
	if fixedRuns || (fixedPoint && os.Getenv("AS_SIMD_FIXED_POINT_SINGLE_PASS") == "1") ||
		(stableAverage && os.Getenv("AS_SIMD_STABLE_AVERAGE_SINGLE_PASS") == "1") {
		calls = 1
	}
	if len(os.Args) == 6 && (os.Args[5] == "json-indent-splats" || os.Args[5] == "json-indent-union" || os.Args[5] == "outside-ranges" || quarterSwar || orderedStreams || widenedMix || os.Args[5] == "word-midpoints" || wordResiduals || wordPredicateMaps || os.Args[5] == "word-gain" || os.Args[5] == "word-widened-gain" || os.Args[5] == "word-shifts" || rangeShifts || os.Args[5] == "float-formats-convert" ||
		os.Args[5] == "float-formats-lookup" || strings.HasPrefix(os.Args[5], "float-formats-pair-lookup") || os.Args[5] == "float-formats-mx" || os.Args[5] == "float-formats-mx-decode" || os.Args[5] == "float-formats-mx-encode" || os.Args[5] == "float-formats-fp4-dot" || os.Args[5] == "float-formats-compact-dots" ||
		os.Args[5] == "float-formats-fp16" || os.Args[5] == "float-formats-fp16-encode" || os.Args[5] == "float-formats-bf16-encode" || os.Args[5] == "float-formats-fp32-scale" || os.Args[5] == "float-formats-dot-lookup" || os.Args[5] == "float-formats-mx-lookup" || os.Args[5] == "float-formats-fp8-convert" || os.Args[5] == "float-formats-prepared-compact" || strings.HasSuffix(os.Args[5], "strict-dot")) {
		calls = 4194304 / length
	}
	if value := os.Getenv("AS_SIMD_COHORT_ROUND_BYTES"); value != "" && len(os.Args) == 6 && (pcmStreams || os.Args[5] == "current-cohort" || os.Args[5] == "end-tiles-cohort" || os.Args[5] == "word-scratch-cohort" || os.Args[5] == "word-unary-stream" || os.Args[5] == "word-cursor-layout" || os.Args[5] == "word-permutation-stream" || os.Args[5] == "word-cost-sweep" || os.Args[5] == "word-asymmetric-sweep" || os.Args[5] == "pointwise-binary" || os.Args[5] == "word-indexed-stream" || os.Args[5] == "difference-gates" || os.Args[5] == "clip-gates" || os.Args[5] == "narrow-masks" || os.Args[5] == "quantize-affine" || os.Args[5] == "saturated-threshold" || os.Args[5] == "saturated-bias" || os.Args[5] == "saturated-bias-map" || os.Args[5] == "threshold-meter" || os.Args[5] == "threshold-meter-words") {
		roundBytes, err := strconv.Atoi(value)
		must(err)
		if roundBytes < length || roundBytes > 1073741824 {
			panic("cohort round byte count must cover the sample and fit in 1 GiB")
		}
		calls = roundBytes / length
	}
	if taggedComposed || nativeQ15 || quantizePack || halfRangeWindows || hashFallback || horizontalExtrema || fullEquality || deltaCount || wideStreams || qwordProducts || windowFanout || thresholdWindows || floatReciprocal || morphologyStages || ternaryLogic || fourInputLogic || mixedSeeds || populationStream || scanExtrema || floatStreams || projectedByteSets || wideLaneCounts {
		calls = 4194304 / length
	}
	if len(os.Args) == 6 && (strings.HasPrefix(os.Args[5], "packed-saturation-") || os.Args[5] == "packed-nibble-lookup" || os.Args[5] == "native-nibble-lookup" || os.Args[5] == "rotate-pipeline" || strings.HasSuffix(os.Args[5], "-scale-chains") || os.Args[5] == "float-formats-native-fp32-scale" || os.Args[5] == "float-formats-sign" || strings.HasPrefix(os.Args[5], "float-formats-quantize") || os.Args[5] == "map-output-fingerprint-packed" || os.Args[5] == "map-output-fingerprint-monitor" || os.Args[5] == "float-formats-packed-meter") {
		calls = 4194304 / length
	}
	if fourMaskInputs && !fourInputLogic && !stencilRows || channelShuffles || nativeMagnitude || rotatedFingerprint || len(os.Args) == 6 && (os.Args[5] == "equal-bitwise-maps" || os.Args[5] == "equal-mask-trees") {
		calls = 8388608 / length
	}
	if boxSums || floatGates || overlapStreams || sparseWordSets || widenedCoefficients || neutralCopyResume {
		calls = 4194304 / length
	}
	if len(os.Args) == 6 && (os.Args[5] == "word-grouped-popcount" || os.Args[5] == "word-wide-popcount" || os.Args[5] == "word-wide-popcount-schedule") {
		calls = 16777216 / length
	}
	if len(os.Args) == 6 && os.Args[5] == "bitmap-map-count-byte" && length < 1024 {
		calls = 2097152 / length
	}
	if constantDots || utf16Length || jsonStructural {
		calls = 16777216 / length
	}
	if jsonChildren {
		work := int(binary.LittleEndian.Uint32(payload[4:8]))
		if work <= 0 {
			panic("child scan fixture has no work")
		}
		calls = max(1, 16777216/work)
	}
	if swarByteCounts {
		calls = 4194304 / length
	}
	if floatFallback || threeInputs {
		calls = 8388608 / length
	}
	if widthSweep || armStreams || mapFusion || mapChain || mapChannel || mapReduction || chachaSwizzle {
		calls = min(calls, 32768)
	}
	if len(payload) == 0 {
		panic("empty payload")
	}
	inputSize, outputOffset := 2*length+16, 3*length
	inputGap, inputHalo := 16, 0
	if text, ok := os.LookupEnv("AS_SIMD_INPUT_HALO"); ok {
		value, err := strconv.Atoi(text)
		if !fourMaskInputs || err != nil || value < 16 || value > 256 || strconv.Itoa(value) != text {
			panic("AS_SIMD_INPUT_HALO requires four inputs and a byte count between 16 and 256")
		}
		inputGap, inputHalo = value, value
	}
	forwardOverlap := 0
	if text, ok := os.LookupEnv("AS_SIMD_FORWARD_OVERLAP"); ok {
		value, err := strconv.Atoi(text)
		if !overlapStreams || outputAlias != "" || err != nil || value <= 0 || value >= length || strconv.Itoa(value) != text {
			panic("AS_SIMD_FORWARD_OVERLAP requires the overlap-streams suite and a positive offset below the input length")
		}
		forwardOverlap = value
		inputSize += value
		outputOffset = value
	}
	if fourMaskInputs {
		inputSize = 4*length + 3*inputGap + inputHalo
		outputOffset = (inputSize + 63) &^ 63
	}
	if threeInputs || threeInputMaps {
		inputSize = 3*length + 32
		outputOffset = inputSize
	}
	input := make([]byte, inputSize)
	for i := range input {
		input[i] = payload[i%len(payload)]
	}
	var matchingRecords, surrogateRecords uint64
	sampledRecords := make(map[string]uint64)
	var difference []byte
	if fullEquality || deltaCount {
		if len(payload) != len(input) {
			panic("record fixture must contain two complete input spans separated by 16 bytes")
		}
		second := input[length+16:]
		if deltaCount {
			difference = make([]byte, length)
			for i := range difference {
				difference[i] = input[i] ^ second[i]
			}
		}
		for offset := 0; offset < length; offset += 16 {
			record := input[offset : offset+16]
			if sampledEquality {
				other := second[offset : offset+16]
				if sparseFields {
					idMatches := bytes.Equal(record[:4], other[:4])
					if idMatches {
						sampledRecords["recordId"]++
					}
					if (record[14]^other[14])&0x17 == 0 {
						sampledRecords["statusFlags"]++
					}
					if idMatches && record[14] == other[14] {
						sampledRecords["idAndType"]++
					}
					continue
				}
				mismatches := uint16(0)
				for lane, value := range record {
					if value != other[lane] {
						mismatches |= 1 << lane
					}
				}
				for i, mask := range []uint16{0x8888, 0xcccc, 0xf0f0, 0xaaaa} {
					if mismatches&mask == 0 {
						sampledRecords[kernels[i]]++
					}
				}
				continue
			}
			if bytes.Equal(record, second[offset:offset+16]) {
				matchingRecords++
			}
			if fullEquality && validSurrogateRecord(record) {
				surrogateRecords++
			}
		}
	}

	rt := wago.NewRuntime()
	defer rt.Close()
	if wideStreams {
		if configureWideRuntime == nil || verifyWideStreams == nil {
			panic("build the native-wide-stream runner with the Wide plugin")
		}
		configureWideRuntime(rt)
	}
	var variants []variant
	outSize := length
	if raster {
		outSize = 12
	}
	if len(os.Args) == 6 && os.Args[5] == "image-moments" {
		outSize = 20 * ((length + 65535) / 65536)
	}
	modulePrefix := ""
	if adlerGroups {
		outSize *= 2
		modulePrefix = "app-"
	}
	if byteDots {
		modulePrefix = "dot-"
	}
	if mapOutputs || erasure {
		outSize *= 2
	}
	if skew >= 0 {
		outputOffset += skew
	}
	allocation := max(inputSize, outputOffset+2*length)
	if mapJoin {
		outSize = 3 * length
		allocation = 6 * length
	}
	if windowFanout {
		allocation += 16
	}
	if mapDiamond {
		outSize = 4 * length
		allocation = 7 * length
	}
	if phase >= 0 {
		allocation += 63
	}
	for _, name := range profiles {
		wasm, err := os.ReadFile(filepath.Join(os.Args[1], modulePrefix+name+".wasm"))
		must(err)
		imports := wago.NewImports()
		imports.HostFunc("env", "abort", func(_ wago.Caller, call wago.HostCall) {
			panic(fmt.Sprintf("AssemblyScript abort at line %d, column %d", call.I32(2), call.I32(3)))
		}).Params(wago.ValI32, wago.ValI32, wago.ValI32, wago.ValI32)
		module, err := rt.Compile(wasm)
		if err != nil {
			panic(fmt.Errorf("compile %s: %w", name, err))
		}
		instance, err := rt.Instantiate(context.Background(), module, wago.WithImports(imports))
		must(err)
		defer instance.Close()
		ptr, err := instance.Invoke("__new", uint64(allocation), 1)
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
		secondSource := base + uint64(length+inputGap+forwardOverlap)
		if inputAlias == "equal" {
			secondSource = base
		}
		variants = append(variants, variant{
			name, fmt.Sprintf("%x", sha256.Sum256(wasm)), instance,
			[4]uint64{base + uint64(outputOffset), base, secondSource, uint64(length / 16)},
		})
	}
	native := variants[0]
	if order == "reverse" {
		slices.Reverse(variants)
	}
	out := json.NewEncoder(os.Stdout)
	zeroes := make([]byte, outSize)
	for _, kernel := range kernels {
		arguments := func(v variant) []uint64 {
			if byteThreshold >= 0 {
				return []uint64{v.args[0], v.args[1], uint64(byteThreshold), v.args[3]}
			}
			if mapPrefixes {
				return []uint64{v.args[0], v.args[1], v.args[2], v.args[3], v.args[3] - uint64(prefixTail)}
			}
			if fourMaskInputs {
				third := v.args[1] + uint64(2*(length+inputGap))
				return []uint64{v.args[0], v.args[1], v.args[2], third, third + uint64(length+inputGap), v.args[3]}
			}
			if signScan {
				return []uint64{v.args[1], v.args[1] + uint64(length)}
			}
			if jsonStructural {
				return []uint64{v.args[1], uint64(length)}
			}
			if utf16Length {
				return []uint64{v.args[1], uint64(length / 2)}
			}
			if threeInputs {
				third := v.args[2] + uint64(length) + 16
				return []uint64{v.args[0], v.args[0] + uint64(length), v.args[1], v.args[2], third, v.args[3]}
			}
			if threeInputMaps {
				third := v.args[2] + uint64(length) + 16
				return []uint64{v.args[0], v.args[1], v.args[2], third, v.args[3]}
			}
			if mapOutputs || parityUpdate {
				if outputAlias != "" {
					return []uint64{v.args[1], v.args[0] + uint64(length), v.args[1], v.args[2], v.args[3]}
				}
				return []uint64{v.args[0], v.args[0] + uint64(length), v.args[1], v.args[2], v.args[3]}
			}
			if mapDiamond {
				return []uint64{v.args[0], v.args[0] + uint64(length), v.args[0] + uint64(2*length),
					v.args[0] + uint64(3*length), v.args[1], v.args[2], v.args[3]}
			}
			if mapJoin {
				return []uint64{v.args[0], v.args[0] + uint64(length), v.args[0] + uint64(2*length), v.args[1], v.args[2], v.args[3]}
			}
			if integerAffine || mapFusion || textStatistics || rangeShifts || horizontalExtrema || laneMemory || prefixCarry || halfRangeWindows {
				return []uint64{v.args[0], v.args[1], v.args[3]}
			}
			if kernel == "countLineBreaks" || kernel == "decrementClippedSamples" {
				return []uint64{v.args[0], v.args[1], v.args[3]}
			}
			if slices.Contains(scalar, kernel) {
				return []uint64{v.args[1], v.args[3]}
			}
			if aliasFirst {
				return []uint64{v.args[1], v.args[1], v.args[2], v.args[3]}
			}
			return v.args[:]
		}
		resetInput := func(v variant) {
			if forwardOverlap != 0 && !v.instance.Write(uint32(v.args[1]), input) {
				panic("cannot restore the overlapping input")
			}
			if outputAlias != "" && !v.instance.Write(uint32(v.args[1]), input[:length]) {
				panic("cannot restore the aliased input")
			}
		}
		resetInput(native)
		if forwardOverlap == 0 && !native.instance.Write(uint32(native.args[0]), zeroes) {
			panic("cannot clear plain SIMD output")
		}
		expectedResult, err := native.instance.Invoke(kernel, arguments(native)...)
		must(err)
		expectedResult = slices.Clone(expectedResult)
		if structuralMask {
			var expected uint64
			for _, c := range input[:length] {
				if c == '[' || c == ']' || c == '{' || c == '}' || (kernel == "countBracketsOrQuotes" && c == '"') {
					expected++
				}
			}
			if !slices.Equal(expectedResult, []uint64{expected}) {
				panic(fmt.Sprintf("%s returned %v, expected %d events", kernel, expectedResult, expected))
			}
		}
		if fullEquality || deltaCount {
			count := matchingRecords
			if sampledEquality {
				count = sampledRecords[kernel]
			}
			if kernel == "deltaChanged" {
				count = uint64(length/16) - count
			}
			if kernel == "surrogateGroups" {
				count = surrogateRecords
			}
			if !slices.Equal(expectedResult, []uint64{count}) {
				panic(fmt.Errorf("%s returned %v, expected %d records", kernel, expectedResult, count))
			}
		}
		if (jsonStructural || signScan) && expectedResult[0] != 0 {
			expectedResult[0] -= native.args[1]
		}
		output, ok := native.instance.Read(uint32(native.args[0]), uint32(outSize))
		if !ok {
			panic("cannot read plain SIMD output")
		}
		if deltaCount && !bytes.Equal(output, difference) {
			panic(kernel + ": incorrect delta bytes")
		}
		expected := slices.Clone(output)
		var expectedInput []byte
		if outputAlias != "" {
			changed, ok := native.instance.Read(uint32(native.args[1]), uint32(length))
			if !ok {
				panic("cannot read the aliased plain SIMD output")
			}
			expectedInput = slices.Clone(changed)
		}
		for _, v := range variants {
			resetInput(v)
			if jsonChildren {
				result, err := v.instance.Invoke("checkChildren", arguments(v)...)
				must(err)
				if result[0]-v.args[1] != uint64(binary.LittleEndian.Uint32(payload[4:8])) {
					panic(v.name + ": incorrect child scan total")
				}
			}
			if forwardOverlap == 0 && !v.instance.Write(uint32(v.args[0]), zeroes) {
				panic("cannot clear output")
			}
			result, err := v.instance.Invoke(kernel, arguments(v)...)
			must(err)
			if (jsonStructural || signScan) && result[0] != 0 {
				result[0] -= v.args[1]
			}
			got, ok := v.instance.Read(uint32(v.args[0]), uint32(outSize))
			if !ok || !bytes.Equal(got, expected) || !slices.Equal(result, expectedResult) {
				if ok {
					for index, want := range expected {
						if got[index] != want {
							panic(fmt.Sprintf("%s: incorrect %s at byte %d (got %02x, expected %02x)",
								v.name, kernel, index, got[index], want))
						}
					}
				}
				panic(v.name + ": incorrect " + kernel)
			}
			if outputAlias != "" {
				changed, ok := v.instance.Read(uint32(v.args[1]), uint32(length))
				if !ok || !bytes.Equal(changed, expectedInput) {
					panic(v.name + ": incorrect aliased output for " + kernel)
				}
			}
		}
		if order == "check" {
			if wideStreams {
				verifyWideStreams(kernel, variants)
			}
			if prefixCarry && os.Args[5] == "prefix-carry-words" {
				checkPrefixBounds(kernel, variants)
			}
			continue
		}
		warmup := 2
		if value := os.Getenv("AS_SIMD_BENCH_WARMUP"); fixedRuns && value != "" {
			var err error
			warmup, err = strconv.Atoi(value)
			must(err)
			if warmup < 0 || warmup > 256 {
				panic("AS_SIMD_BENCH_WARMUP must be between 0 and 256")
			}
		}
		samples := make([][]int64, len(variants))
		for round := 0; round < warmup+9; round++ {
			for i := range variants {
				index := (i + round) % len(variants)
				v := variants[index]
				args := arguments(v)
				resetInput(v)
				start := time.Now()
				for j := 0; j < calls; j++ {
					_, err := v.instance.Invoke(kernel, args...)
					must(err)
				}
				if round >= warmup {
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
			if warmup != 2 {
				receipt["warmup"] = warmup
			}
			if byteThreshold >= 0 {
				receipt["byteThreshold"] = byteThreshold
			}
			if mapPrefixes {
				receipt["mapPrefixTail"] = prefixTail
			}
			if outputAlias != "" {
				receipt["outputAlias"] = outputAlias
			}
			if forwardOverlap != 0 {
				receipt["forwardOverlap"] = forwardOverlap
			}
			if inputAlias != "" {
				receipt["inputAlias"] = inputAlias
			}
			if fourMaskInputs {
				receipt["inputSpans"] = 4
			}
			if inputHalo != 0 {
				receipt["inputHalo"] = inputHalo
			}
			if threeInputMaps {
				receipt["inputSpans"] = 3
			}
			if phase >= 0 {
				receipt["bufferPhase"] = v.args[1] & 63
			}
			if skew >= 0 {
				receipt["outputPhase"] = v.args[0] & 63
			}
			must(out.Encode(receipt))
		}
	}
	if order == "check" {
		fmt.Println("All Wago variants matched the reference profile.")
	}
}
