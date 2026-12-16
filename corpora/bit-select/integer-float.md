# Integer-backed FP32 pipelines

When a function converts bounded integer lanes to FP32 and later converts
back, the transform can keep the intervening arithmetic in integer SIMD.
It starts with widened halfwords or bounded masks and shifts, then checks
each add, subtract, multiply, and extremum. Every intermediate must stay
within ±2²⁴, where binary32 represents every integer exactly. Rounding
those lanes is redundant, and the final unsigned conversion clamps
negative lanes to zero. Set `AS_SIMD_EXACT_FLOAT_INTEGER=0` to isolate the
rewrite.
[WebAssembly binary32 representation](https://webassembly.github.io/spec/core/syntax/values.html#floating-point).

The corpus tests PCM mixing with integer gains, luma adjustment, and
inverted depth calibration. It compares against stock ASC, the transform
with this rewrite disabled, and equivalent handwritten integer SIMD.
The oracle sweeps all 65,536 halfword values at both alignments. It also
checks a later clamp cannot hide an out-of-range intermediate, and that
fractional constants and signedness changes keep their original conversions.

```sh
arch=arm64
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/integer-float.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: integer-backed FP32 pipelines' -- \
  sh corpora/bit-select/integer-float.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-integer-float.mjs "build/integer-float/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
