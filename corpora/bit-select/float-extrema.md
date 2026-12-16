# Floating-point compare and select

For a strict comparison, both equality and unordered comparisons choose
the false arm. The transform puts that arm first in `pmin` or `pmax`,
so the same original bits are returned for signed zero and NaNs.
For example, `bitselect(a, b, f32x4.lt(a, b))` becomes
`f32x4.pmin(b, a)`. The same rule applies to the XOR-and form of a vector
select and to binary64 lanes. Inclusive comparisons can choose a
different zero on a tie and keep their original select.
[WebAssembly pseudo-extremum semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-fpmin).

The corpus covers two depth inputs, an audio peak envelope, and a
spectrum ceiling. It compares stock ASC, the transform with the
extrema folds disabled, handwritten pseudo extrema, and automatic
rewrites. The oracle compares integer bits for both alignments.
It includes both signs of zero, signaling and quiet NaNs, and random
binary32 and binary64 inputs. A separate check covers overlapping buffers
and bytes written before memory traps.

```sh
arch=arm64
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/float-extrema.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: floating-point compare and select' -- \
  sh corpora/bit-select/float-extrema.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-float-extrema.mjs "build/float-extrema/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
