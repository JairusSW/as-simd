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
