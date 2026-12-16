# Exact fractional gains in integer SIMD

The transform can represent an FP32 lane as an integer numerator times a
power of two. It checks every intermediate numerator against the binary32
precision bound and supports denominators up to 2³⁰. Addition, subtraction,
and extrema align denominators with integer shifts. Multiplication combines
the denominators. Every nonzero supported value is a normal FP32 value,
and the proof rejects chains that could lose precision.
[WebAssembly floating-point representation](https://webassembly.github.io/spec/core/syntax/values.html#floating-point).

The last arithmetic shift implements floor. Adding one less than the
denominator before the shift implements ceiling. Signed truncation
applies that correction only to negative lanes. Nearest-even adds a
half-denominator bias adjusted by the parity of the floor, so it handles
ties on both sides of zero. Unsigned output still clamps negative results
to zero.

Set `AS_SIMD_DYADIC_FLOAT=1` to enable the experiment. The corpus includes
a 3:1 dry/wet audio mix, signed sensor calibration, and a depth map rounded
up for conservative depth testing. The test covers every 16-bit sample,
all eight low-bit patterns of the wet channel for rounding ties, both
alignments, overlapping buffers, and partial writes before traps.

```sh
arch=arm64
export AS_SIMD_DYADIC_CORPUS=1
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/integer-float.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: exact fractional gains' -- \
  sh corpora/bit-select/integer-float.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-integer-float.mjs "build/dyadic-float/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
