# Packed nearest-even byte blends

The transform recognizes a four-vector FP32 blend whose inputs come
from two byte vectors. Instead of widening the bytes to halfwords,
widening again for FP32, and packing the rounded results, it computes
the nearest-even blend directly in sixteen byte lanes. It handles
signed and unsigned 1:1 and 3:1 weights.

The rewrite keeps the original load order. When a high-half widening
reuses the local that holds a byte vector, the transform keeps the byte
value in a temporary before the overwrite. It retains live widening
assignments for any other consumers. The two packed schedules use the
same tie corrections as the [halfword blends](float-blend.md).

The corpus covers luma, exposure, and signed feature blends. Its scalar
oracle checks all 65,536 byte pairs with aligned and unaligned pointers.
The widened control uses the existing halfword packed blends. The
handwritten version uses native byte averages in stock ASC.

## Apple M4 Max

Rates are input MiB/s in the aligned 1 MiB pair with stock SIMD.
Ratios are geometric means across 64 KiB and 1 MiB at both alignments.
The ARM64 V8 and JavaScriptCore profiles use the ceiling-plus-correction
schedule for quarter blends. Wago uses half-up for signed quarter
blends and ceiling for unsigned quarter blends.
The `verify-selected` action checks the default modules against the
measured variants. Set `AS_SIMD_BYTE_FLOAT_BLEND=0` to keep the
halfword lowering.

| Runtime | Kernel | Selected MiB/s | vs. stock | vs. halfword pass | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Luma quarter blend | 17,478 | 3.79× | 2.11× | 1.21× |
| V8 | Exposure mean | 37,281 | 7.97× | 2.70× | 1.39× |
| V8 | Signed feature quarter blend | 14,299 | 3.14× | 2.10× | 1.17× |
| V8 | Signed feature mean | 26,857 | 5.76× | 2.58× | 1.30× |
| JavaScriptCore | Luma quarter blend | 24,224 | 4.48× | 2.53× | 1.09× |
| JavaScriptCore | Exposure mean | 37,551 | 7.46× | 2.59× | 1.07× |
| JavaScriptCore | Signed feature quarter blend | 18,851 | 3.49× | 2.44× | 1.08× |
| JavaScriptCore | Signed feature mean | 30,380 | 5.51× | 2.65× | 1.01× |
| Wago | Luma quarter blend | 20,202 | 4.01× | 2.08× | 1.58× |
| Wago | Exposure mean | 24,187 | 4.38× | 1.55× | 1.43× |
| Wago | Signed feature quarter blend | 18,363 | 3.66× | 2.31× | 1.49× |
| Wago | Signed feature mean | 21,398 | 3.95× | 1.88× | 1.35× |

[Paired timings and hashes](byte-float-blend-results/d5221691/arm64).

## Ryzen 9 5950X

The AMD64 profiles select the same byte schedules as ARM64. Rates
and ratios use the same alignments and comparisons as the Apple
capture.

| Runtime | Kernel | Selected MiB/s | vs. stock | vs. halfword pass | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Luma quarter blend | 21,994 | 8.17× | 2.13× | 2.21× |
| V8 | Exposure mean | 23,977 | 10.75× | 1.89× | 1.63× |
| V8 | Signed feature quarter blend | 18,384 | 7.43× | 2.32× | 2.72× |
| V8 | Signed feature mean | 24,291 | 10.36× | 2.33× | 2.36× |
| JavaScriptCore | Luma quarter blend | 19,894 | 12.22× | 2.37× | 1.22× |
| JavaScriptCore | Exposure mean | 23,378 | 14.63× | 2.13× | 1.31× |
| JavaScriptCore | Signed feature quarter blend | 18,008 | 5.97× | 2.38× | 1.22× |
| JavaScriptCore | Signed feature mean | 24,624 | 8.23× | 2.42× | 1.26× |
| Wago | Luma quarter blend | 13,848 | 8.87× | 1.98× | 1.80× |
| Wago | Exposure mean | 17,748 | 11.14× | 1.96× | 1.88× |
| Wago | Signed feature quarter blend | 12,540 | 5.86× | 2.09× | 1.68× |
| Wago | Signed feature mean | 15,492 | 7.55× | 2.02× | 1.76× |

[Paired timings and hashes](byte-float-blend-results/d5221691/x64).

## Reproduce

```sh
arch=arm64
export AS_SIMD_BYTE_BLEND_CORPUS=1
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/float-blend.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: packed nearest-even byte blends' -- \
  sh corpora/bit-select/float-blend.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-float-blend.mjs "build/byte-float-blend/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
