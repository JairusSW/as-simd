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
