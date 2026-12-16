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

The conformance suite compares destination codes against an independent
oracle on ties, adjacent FP32 inputs, subnormals, special values, saturation,
and mixed exponent buffers. The MX suite checks the scaled callers. The
benchmark includes both a concentrated FP32 exponent distribution and
a buffer of raw FP32 bit patterns.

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
