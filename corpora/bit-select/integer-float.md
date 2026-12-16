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

## Ryzen 9 5950X

Rates and ratios use the same sizes and layouts as the Apple capture.
All nine cases also improved over the isolated transform control.

| Runtime | Kernel | as-simd MiB/s | vs. stock | vs. prior transform | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM mix with gain | 16,780 | 3.30× | 2.63× | 1.99× |
| V8 | Pixel gain | 35,425 | 7.78× | 6.10× | 3.27× |
| V8 | Depth offset | 23,897 | 5.06× | 4.25× | 1.75× |
| JavaScriptCore | PCM mix with gain | 17,144 | 2.66× | 2.63× | 1.14× |
| JavaScriptCore | Pixel gain | 36,057 | 6.06× | 5.82× | 1.42× |
| JavaScriptCore | Depth offset | 22,407 | 5.14× | 5.22× | 1.10× |
| Wago | PCM mix with gain | 11,238 | 2.57× | 2.38× | 1.47× |
| Wago | Pixel gain | 29,832 | 5.00× | 4.79× | 2.20× |
| Wago | Depth offset | 16,861 | 4.41× | 4.28× | 1.62× |

[Paired timings and hashes](integer-float-results/aa1a1569/x64).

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
