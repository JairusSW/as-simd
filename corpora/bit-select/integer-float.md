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

## Apple M4 Max

Rates are input MiB/s for aligned 1 MiB buffers in the comparison with
stock SIMD. Ratios are geometric means across 64 KiB and 1 MiB at both
alignments. The handwritten inputs use integer SIMD compiled with stock ASC.

| Runtime | Kernel | as-simd MiB/s | vs. stock | vs. prior transform | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM mix with gain | 17,096 | 1.70× | 1.69× | 1.00× |
| V8 | Pixel gain | 50,091 | 2.16× | 1.29× | 1.51× |
| V8 | Depth offset | 29,680 | 2.19× | 1.71× | 1.46× |
| JavaScriptCore | PCM mix with gain | 19,632 | 1.64× | 1.65× | 1.00× |
| JavaScriptCore | Pixel gain | 56,554 | 1.43× | 1.43× | 1.15× |
| JavaScriptCore | Depth offset | 24,037 | 1.39× | 1.39× | 1.00× |
| Wago | PCM mix with gain | 18,723 | 1.68× | 1.52× | 1.36× |
| Wago | Pixel gain | 36,937 | 1.53× | 1.11× | 1.42× |
| Wago | Depth offset | 24,027 | 1.37× | 1.37× | 1.21× |

[Paired timings and hashes](integer-float-results/aa1a1569/arm64).

## Reproduce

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
