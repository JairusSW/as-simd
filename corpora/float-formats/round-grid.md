# One rounding grid for normal and subnormal values

The experimental SIMD encoder handles FP4 E2M1, both FP6 formats, both
FP8 formats, and binary16. It chooses a power-of-two binary32 grid whose
ULP equals one destination step. Clamping the exponent to the first
normal exponent gives every destination subnormal the same fixed
spacing. Adding the positive grid value performs one round-to-nearest,
ties-to-even operation, and subtracting its binary32 encoding gives the
number of rounded steps. An integer offset supplies the destination
exponent. This also handles a rounded significand that carries into
the next exponent.

The encoder clamps magnitudes above the output range before constructing
the grid. It restores each input sign, including negative zero, and uses
the same format-specific overflow and NaN codes as the control.
`AS_SIMD_MINIFLOAT_GRID=shift` and `mul` select two integer offset
schedules. The handwritten profile selects the shift implementation
with an AssemblyScript compile-time constant.

For FP4, FP6, and FP8 buffer encoding, ARM64 defaults to multiply on
V8 and JavaScriptCore and shift on Wago. AMD64 defaults to multiply
on V8 and Wago. Binary16, MX encoding, and AMD64 JavaScriptCore use
their previous schedules by default. Set `AS_SIMD_MINIFLOAT_GRID=0`
to disable the compact buffer preset.

The conformance suite compares destination codes against an independent
oracle on ties, adjacent FP32 inputs, subnormals, special values, saturation,
and mixed exponent buffers. The MX suite checks the scaled callers. The
benchmark includes both a concentrated FP32 exponent distribution and
a buffer of raw FP32 bit patterns.

The six default builds emit the measured compact encoder bodies and the
control binary16 body. The ordinary SIMD build is byte-identical to the
original SIMD control without the transform. V8 and JavaScriptCore
passed the encoding oracle, and Wago matched all 2,430 fixture cases.

## Throughput

Rates use 1 MiB of input per call. Ratios are geometric means across FP4,
FP6, and FP8 on both input distributions. Stock SIMD and the matched
as-simd control were measured in separate pairs.

| Host | Runtime | Grid schedule | vs. stock SIMD | vs. matched control |
| --- | --- | --- | ---: | ---: |
| M4 Max | V8 | Multiply | 1.18× | 1.05× |
| M4 Max | JavaScriptCore | Multiply | 1.06× | 1.06× |
| M4 Max | Wago | Shift | 1.18× | 1.07× |
| Ryzen 5950X | V8 | Multiply | 1.36× | 1.11× |
| Ryzen 5950X | JavaScriptCore | Multiply | 0.98× | 0.99× |
| Ryzen 5950X | Wago | Multiply | 1.14× | 1.14× |

Ryzen Wago FP6 E2M3 reached **6,546 MiB/s** on mixed FP32 input,
**1.20×** the control, and **6,551 MiB/s** on raw FP32 bits,
**1.18×** the control. The same compact schedule selections improved all
five encoder kernels at 64 KiB on the five qualified profiles.
Binary16 regressed by up to 20% at 1 MiB, and Ryzen JavaScriptCore's
FP8 E4M3FN was 0.92× its control on both inputs.
[M4 samples and hashes](results/round-grid/arm64.tar.gz),
[Ryzen samples and hashes](results/round-grid/x64.tar.gz).

## Reproduce

```sh
arch=arm64                    # x64 on Ryzen
out="build/float-round-grid/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- npm run build:transform
atock -t build -- sh corpora/float-formats/build-round-grid.sh "$arch" "$out"
node corpora/float-formats/input.mjs "$out/mixed-fp32.bin" convert
node corpora/float-formats/input.mjs "$out/raw-fp32.bin" fp8-convert
atock -t bench -d 'as-simd: compact floating-point rounding grids' -e 2m -- sh -eu -c '
  for fixture in mixed-fp32 raw-fp32; do
    AS_SIMD_PAIRED_INPUT="$1/$fixture.bin" AS_SIMD_PAIRED_RESULTS="$1/$fixture" \
      sh corpora/measure-paired-streams.sh "$1" float-formats-round-grid "$2" shift mul
  done
' sh "$out" "$revision"
for fixture in mixed-fp32 raw-fp32; do
  node corpora/float-formats/report-round-grid.mjs "$out" "$fixture"
done
```

## Cap the input at the last output code

The AMD64 buffer profiles clamp the FP32 magnitude at the value of the
last output code before rounding. That value is exactly on the
destination grid. Round-to-nearest, ties-to-even is monotone across
each format's code boundaries, so rounding a magnitude capped at
that value gives the same saturated code as clamping the result.
The NaN classifier still reads the original FP32 input.

The bit-mask schedule reads the rounded step count from the low
bits of the biased FP32 sum. The mask includes the carry bit for a
significand that rounds into the next exponent. The multiply
schedule computes the exponent offset with a packed integer product.
These are also available as explicit experiments with
`AS_SIMD_MINIFLOAT_GRID=cap-bits` and `AS_SIMD_MINIFLOAT_GRID=cap-mul`.

The AMD64 defaults use the bit mask for FP4 E2M1, FP6 E2M3, and
binary16. V8 and Wago use the multiply schedule for FP6 E3M2,
while JavaScriptCore uses the bit mask. All three use multiply for
FP8 E4M3FN. JavaScriptCore and Wago also use multiply for E5M2.
Set `AS_SIMD_CAPPED_BUFFER_GRID=0` to restore the earlier buffer
schedules. The experiment measures both schedules independently,
and the qualifier compares each default encoder body with its
selected measured candidate.

The figures are geometric means across the six encoders on a Ryzen
5950X at 1 MiB per call. The ranges cover mixed FP32 data and raw FP32
encodings. The control is the earlier tuned transform. The hand
profile is the original shift-grid implementation.

| Runtime | vs. stock SIMD | vs. prior transform | vs. hand shift grid |
| --- | ---: | ---: | ---: |
| V8 | 2.05–2.06× | 1.26–1.27× | 1.73–1.74× |
| JavaScriptCore | 1.40× | 1.24× | 2.01–2.07× |
| Wago | 1.34× | 1.10–1.28× | 1.25–1.26× |

On mixed FP32 input, V8 binary16 reached 7,418 MiB/s from 4,490 MiB/s.
On raw FP32 input, JavaScriptCore E4M3FN reached 7,260 MiB/s from
5,892 MiB/s, and Wago E5M2 reached 9,083 MiB/s from 6,381 MiB/s.
The bit-mask schedule slowed V8 E4M3FN by about 9%, so that
combination uses the multiply schedule.

The [AMD64 capture](results/round-grid/capped-x64.tar.gz) contains the
Wasm, raw timings and content hashes. Reproduce it with:

```sh
export AS_SIMD_CAPPED_GRID=1 AS_SIMD_PAIRED_SIZES=1048576
out=build/capped-grid/x64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/float-formats/build-round-grid.sh x64 "$out"
node corpora/float-formats/input.mjs "$out/mixed-fp32.bin" convert
node corpora/float-formats/input.mjs "$out/raw-fp32.bin" fp8-convert
atock -t bench -d 'as-simd: capped packed-float rounding' -e 2m -- taskset -c 2 sh -ec '
  for fixture in mixed-fp32 raw-fp32; do
    AS_SIMD_PAIRED_INPUT="$1/$fixture.bin" AS_SIMD_PAIRED_RESULTS="$1/$fixture" \
      sh corpora/measure-paired-streams.sh "$1" float-formats-capped-grid 227dfd64ddb3760ae8547eb69a27da38c6cd8676 cap-bits cap-mul
  done
' sh "$out"
for fixture in mixed-fp32 raw-fp32; do
  node corpora/float-formats/report-round-grid.mjs "$out" "$fixture"
done
```

### Removing modular offsets in user code

The [plain AssemblyScript fixture](round-grid-offset.ts) expresses the
same low-bit extraction as an integer subtraction followed by a mask.
Since the grid has zero low bits, the subtraction cannot change those
bits. The transform follows the grid's assignment, including through
loop-invariant constants, and emits the mask directly on the FP32 sum.
It keeps any memory access that could trap and declines the rewrite
when the discarded operand can write to a local.

To compare emitted Wasm and run the scalar oracle, use the same `out`
directory after building the profiles above:

```sh
for mode in 0 1; do
  AS_SIMD_MODULAR_LANES="$mode" node_modules/.bin/asc \
    corpora/float-formats/round-grid-offset.ts --config none --enable simd -O3 \
    --transform ./transform -o "$out/modular-$mode.wasm"
done
node corpora/float-formats/check-capped-grid.mjs "$out" --modular
```
