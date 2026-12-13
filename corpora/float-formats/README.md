# Floating-point kernels

The public module is available from `as-simd` and
`as-simd/assembly/float`. It provides scalar and packed conversions
for FP4, FP6, FP8, FP16, and BF16, dot products over packed data, and
FP32 and FP64 buffer arithmetic.

```ts
import { FloatFormat, encodeFloats, dotPacked } from "as-simd/assembly/float";

export function quantizedDot(lhs: usize, rhs: usize, a: usize, b: usize, count: usize): f32 {
  encodeFloats(lhs, a, count, FloatFormat.E2M1);
  encodeFloats(rhs, b, count, FloatFormat.E2M1);
  return dotPacked(lhs, rhs, count, FloatFormat.E2M1);
}
```

## Formats and arithmetic

| `FloatFormat` | Encoding | Overflow |
| --- | --- | --- |
| `E2M1` | OCP FP4, including signed zero and subnormals | Finite saturation |
| `E2M3`, `E3M2` | OCP FP6, including signed zero and subnormals | Finite saturation |
| `E4M3FN` | OCP FP8 E4M3, with NaN and finite exponent extremes | Finite saturation by default, NaN with `saturate=false` |
| `E5M2` | OCP FP8 E5M2, with infinity and NaN | Finite saturation by default, infinity with `saturate=false` |
| `F16` | IEEE 754 binary16 | Infinity |
| `BF16` | bfloat16 | Infinity |

`encodeFloat` accepts FP32 and returns a right-aligned `u16` code.
`decodeFloat` converts that code to FP32. Conversions round to nearest
with ties to even. FP4 and FP6 have no NaN encoding and map NaN
inputs to positive zero. NaNs in formats that can represent them
are returned as quiet NaNs. The FP8 `saturate` argument selects
the conversion policy for overflow and infinity. These are unscaled
interchange values. [OCP MX specification](https://www.opencompute.org/documents/ocp-microscaling-formats-mx-v1-0-spec-final-pdf), [OCP FP8 specification](https://www.opencompute.org/documents/ocp-8-bit-floating-point-specification-ofp8-revision-1-0-2023-12-01-pdf-1), [BF16 format reference](https://docs.riscv.org/reference/isa/extensions/bf16min/_attachments/riscv-bfloat16.pdf).

`encodeFloats` and `decodeFloats` operate on buffers with an element
count. Compact encodings are bit-packed in little-endian order, with
the first FP4 value in the low nibble and zero padding at the end.
Allocate `ceil(count * floatBits(format) / 8)` encoded bytes and
`4 * count` FP32 bytes. Conversions require disjoint input and output
spans. Unaligned pointers and partial vector tails are supported.
[ONNX FP4 packing](https://onnx.ai/onnx/technical/float4.html), [ONNX FP6 packing](https://onnx.ai/onnx/technical/float6.html).

`dotPacked` returns FP32. FP4 uses an exact integer accumulator and
rounds once to FP32, with SIMD nibble lookups and widening signed
products when SIMD is enabled. Other packed formats and `dotF32`
use four FP32 partial sums. `dotF64` uses two FP64 partial sums.
The SIMD and scalar paths use the same reduction order and separate
multiply and add operations. `addF32`, `mulF32`, `addF64`, and
`mulF64` support a destination equal to either operand. Shifted
overlap between inputs and output is outside the buffer contract.

## Build and verify

```sh
npm run build:transform
npm run test:float
```

The oracle covers every encoded bit pattern, every finite rounding
midpoint and its adjacent FP32 values, overflow boundaries, packing
tails, unaligned spans, and FP4 accumulation across a SIMD accumulator
flush. The build checks SIMD-free modules with SIMD features disabled in
the validator and exercises the as-simd transform entry point.

## Benchmark

```sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: float formats' -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago
node corpora/float-formats/report.mjs
```

Rates count actual source bytes in one input span. The decoder
buffers use the same output sizes as the dot products' input sizes.
FP4 and BF16 inputs to those decode calls use one-eighth and one-half
as many bytes respectively.

### Initial ARM64 results

M4 Max throughput in MiB/s at `c691d5ce`. FP4 decode reads 128 KiB per call and
BF16 decode reads 512 KiB. The other kernels read 1 MiB per input.
Values give scalar followed by SIMD throughput.

| Runtime | FP4 dot | FP4 decode | BF16 decode | BF16 encode | FP32 dot | FP64 dot |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 606 → 8,803 | 329 → 6,658 | 2,497 → 13,411 | 8,063 → 16,186 | 19,352 → 22,120 | 22,155 → 22,489 |
| JavaScriptCore | 725 → 17,302 | 253 → 7,222 | 3,587 → 19,252 | 7,214 → 23,911 | 19,899 → 21,778 | 21,913 → 21,745 |
| Wago | 542 → 11,874 | 218 → 1,877 | 1,867 → 10,882 | 4,804 → 15,166 | 11,902 → 21,236 | 19,890 → 21,983 |

[Both buffer sizes](results/arm64.jsonl), [raw samples and host snapshot](results/arm64.tar.gz).

### SIMD-free FP4 and BF16 decoding

The FP4 decoder uses a packed byte lookup and widens two nibbles per
output store. The BF16 decoder widens two words together and sets the
quiet bit using one packed carry test. Both retain a single-value tail.
The following M4 Max rates compare two SIMD-free builds directly.

| Runtime | FP4, prior → SWAR (MiB/s) | BF16, prior → SWAR (MiB/s) |
| --- | ---: | ---: |
| V8 | 266 → 750 | 2,468 → 7,373 |
| JavaScriptCore | 258 → 999 | 3,679 → 7,564 |
| Wago | 221 → 576 | 1,849 → 5,457 |

The table uses 128 KiB of FP4 and 512 KiB of BF16 input. The proof
also covers 8 KiB of FP4 and 32 KiB of BF16.
[Paired rates](results/arm64-swar.jsonl), [raw samples](results/arm64-swar.tar.gz).

```sh
npm run test:float
sh corpora/float-formats/build-decode.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed float decoders' -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago swar
node corpora/float-formats/report.mjs build/float-formats/swar-results arm64 swar
```

### Packed FP6, FP8, FP16, and BF16 dot products

The SIMD kernels decode four codes in vector lanes before multiplying
and accumulating. The SIMD-free kernels fetch four packed codes per
operand in a word and extract their lanes with shifts. Each kernel
selects the format before entering its hot loop. Both builds retain the
four FP32 partial sums and ordered tail of the previous implementation.
The extra oracle exercises every interchange code through the dot path,
including subnormals, signed zero, infinities, and NaNs.

The comparison builds the old implementation at `513921f0` and the
current implementation with the same AssemblyScript version and
optimization level. It pairs SIMD with SIMD and SIMD-free with
SIMD-free. The packed input fixture has varying signs and mantissas
and finite values in all six formats. Rates count bytes in one packed
input, rounded down to a complete three-byte group for FP6.

#### M4 Max SIMD throughput

Rates are MiB/s of one input at about 1 MiB per call. Each multiplier
compares against the previous SIMD-enabled implementation.

| Dot format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 1,119 (11.25×) | 1,471 (14.01×) | 697 (8.51×) |
| FP6 E3M2 | 1,136 (8.72×) | 1,485 (10.60×) | 692 (6.84×) |
| FP8 E4M3FN | 1,374 (4.35×) | 1,890 (6.80×) | 1,018 (6.22×) |
| FP8 E5M2 | 1,329 (3.60×) | 1,772 (5.37×) | 895 (5.27×) |
| FP16 | 2,753 (3.73×) | 3,544 (4.85×) | 1,873 (5.46×) |
| BF16 | 11,355 (9.00×) | 10,283 (6.23×) | 7,641 (17.64×) |

The six-kernel SIMD module shrank from 23,023 to 10,630 bytes.
The SIMD-free module shrank from 22,655 to 14,050 bytes. The host
was on AC power with background VM and desktop activity.

#### M4 Max SIMD-free throughput

The SIMD-free gains at the same input sizes were 1.50× on V8, 1.44×
on JavaScriptCore, and 1.53× on Wago as geometric means across all six
formats. BF16 reached 4,049 MiB/s, 4,234 MiB/s, and 2,424 MiB/s
respectively. Every runtime and format improved at both tested sizes.
[SIMD rates](results/arm64-dot.jsonl), [SIMD-free rates](results/arm64-dot-swar.jsonl),
[raw samples and host snapshots](results/arm64-dot.tar.gz).

#### Reproduce the dot comparison

```sh
npm run test:float
sh corpora/float-formats/build-dot.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed float dots' -- sh -eu -c '
for profile in dot dot-swar; do
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago "$profile"
  node corpora/float-formats/report.mjs "build/float-formats/$profile-results" arm64 "$profile"
done
'
```

To replay the archive, build the modules, extract the archive into an
empty directory, and pass its `dot-results` or `dot-swar-results`
directory to the corresponding report command.

### Bulk conversion for FP4, FP6, FP8, and FP16

Bulk conversions select the format before entering the loop.
The SIMD encoders round four FP32 values at a time. Integer rounding
handles normal values, and exact power-of-two scaling followed by
ties-to-even rounding handles compact subnormals. FP16 and FP8 narrow
the vector's codes directly into their packed fields. The SIMD decoders
reuse the packed dot product's widening, with quiet NaNs and their
sign and payload preserved in the output. SIMD-free decoders load
four codes into an integer word.

The oracle compares every finite rounding midpoint and its adjacent
FP32 values through the bulk encoders as well as the scalar entry
point. It checks both FP8 overflow modes and checks decoded NaN
payloads by inspecting the actual bits in memory. The tail tests
use valid input or output spans ending at the linear memory boundary.

The paired capture compares conversion revision `e0c993ec` with the
same build mode at `a184ba6f`. It uses a deterministic FP32 fixture with varying signs,
exponents, and mantissas. Decoders interpret those bytes as the
encoded input. Throughput counts the source bytes of each operation.

```sh
npm run test:float
sh corpora/float-formats/build-convert.sh
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed float conversions' -- sh -eu -c '
for profile in convert convert-swar; do
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago "$profile"
  node corpora/float-formats/report.mjs "build/float-formats/$profile-results" arm64 "$profile"
done
'
```

At the larger size on M4 Max, geometric-mean gains across the
11 conversions were 5.09× on V8, 6.51× on JavaScriptCore, and 5.06×
on Wago for SIMD. SIMD-free gains were 1.15×, 1.12×, and 1.17×.
Some small FP6 and FP8 SIMD-free decode cases regressed by up to 7%.

| SIMD operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP4 encode | 7,754 | 10,281 | 6,772 |
| FP8 E4M3FN encode | 8,069 | 11,344 | 6,677 |
| FP16 encode | 8,440 | 11,853 | 8,106 |
| FP16 decode | 4,352 | 6,242 | 4,376 |

The table gives MiB/s of source bytes at 1 MiB of FP32 per call.
The FP16 decoder reads 512 KiB and produces 1 MiB of FP32. The M4
was on AC power with active background processes.
[All SIMD rates](results/arm64-convert.jsonl), [all SIMD-free rates](results/arm64-convert-swar.jsonl),
[raw samples](results/arm64-convert.tar.gz).

#### SIMD-free FP6 and FP8 lookup decoding

FP6 and FP8 values fit in the upper half of an FP32 word. The
SIMD-free decoder loads those bits from four magnitude tables
totaling 640 bytes, restores the lane signs, and writes two FP32
results per store. Infinity encodings and quiet NaN payloads use
the same bits as the scalar decoder. The SIMD benchmark module
remains byte-identical to the bulk conversion capture.

The phase-matched comparison uses the grouped scalar decoder from
`cdafac45` and pins the input buffer phase at zero. Its build
validates SIMD-free WebAssembly before timing.

At the larger size, the four-format geometric mean improved 3.20×
on V8, 3.77× on JavaScriptCore, and 3.26× on Wago. Every runtime and
format improved at both sizes. M4 Max rates below are MiB/s of
encoded input, with the paired improvements in parentheses.

| Decode format | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP6 E2M3 | 1,377 (4.33×) | 1,728 (5.31×) | 1,064 (3.93×) |
| FP6 E3M2 | 1,375 (3.25×) | 1,682 (3.87×) | 1,078 (3.21×) |
| FP8 E4M3FN | 1,941 (2.92×) | 2,328 (3.36×) | 1,475 (3.26×) |
| FP8 E5M2 | 1,923 (2.55×) | 2,433 (2.92×) | 1,409 (2.75×) |

FP6 reads 192 KiB, and FP8 reads 256 KiB per call. The lookup
benchmark module grew from 9,201 to 10,155 bytes.
[Paired rates](results/arm64-lookup.jsonl), [raw samples and host snapshot](results/arm64-lookup.tar.gz).

```sh
npm run test:float
sh corpora/float-formats/build-convert.sh lookup
sh corpora/json-as/digit-runs/build-wago.sh build/float-formats/wago-build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed float lookup' -- \
  sh corpora/float-formats/measure.sh build/float-formats/wago-build/wago lookup
node corpora/float-formats/report.mjs build/float-formats/lookup-results arm64 lookup
```
