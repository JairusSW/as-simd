# Combining predicates on normalized bytes

The transform can compile comparisons on raw and normalized copies of
the same byte vector into one classifier. It enumerates all 256 original
byte values and applies the source operations, including wrapping
addition, subtraction, bitwise masks, and constant lane shifts.
It then uses the existing range, masked range, or nibble-table
synthesis to build the classifier.

The source vector stays in a live local. If the original expression
assigns an intermediate normalization to a different local, the
assignment remains visible to its later readers. The rewrite rejects
expressions that overwrite the raw vector or combine independent
source vectors.

The corpus counts UTF-8 non-leading bytes, ASCII hex digits, JSON number
candidates, and token characters. It checks every byte in every lane at
both alignments, verifies block tails, and checks out-of-bounds loads
still trap. The control uses the prior transform. The handwritten
sources use bounded comparisons or nibble tables.

```sh
arch=arm64
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/text-masks/projected-byte-sets.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: projected byte classification' -- \
  sh corpora/text-masks/projected-byte-sets.sh measure "$arch"
for phase in 0 1; do
  node corpora/text-masks/report-projected-byte-sets.mjs "build/projected-byte-sets/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
