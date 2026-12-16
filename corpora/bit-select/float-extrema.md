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

## Apple M4 Max

Rates are input MiB/s for aligned 1 MiB buffers, paired with stock SIMD.
Ratios are geometric means across 64 KiB and 1 MiB at both alignments.
The handwritten baseline uses explicit pseudo extrema compiled with
stock ASC.

| Runtime | Kernel | as-simd MiB/s | vs. stock | vs. transform with folds disabled | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Nearer depth | 37,383 | 1.00× | 1.00× | 1.00× |
| V8 | Audio peak | 37,296 | 0.99× | 1.00× | 1.00× |
| V8 | Spectrum ceiling | 46,841 | 1.49× | 1.36× | 1.03× |
| JavaScriptCore | Nearer depth | 36,433 | 1.13× | 0.99× | 1.17× |
| JavaScriptCore | Audio peak | 36,247 | 1.13× | 0.99× | 1.17× |
| JavaScriptCore | Spectrum ceiling | 55,252 | 1.33× | 1.18× | 1.23× |
| Wago | Nearer depth | 29,502 | 1.37× | 1.16× | 1.20× |
| Wago | Audio peak | 29,421 | 1.36× | 1.16× | 1.19× |
| Wago | Spectrum ceiling | 39,507 | 1.43× | 1.22× | 1.39× |

[Paired timings and hashes](float-extrema-results/d28e020e/arm64).

## Reproduce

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
