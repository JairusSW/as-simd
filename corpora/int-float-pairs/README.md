# Comparisons between two converted integers

Set `AS_SIMD_INT_FLOAT_PAIRS=1` to compare two integer inputs directly
when their floating-point conversions are exact. All 32-bit integers
are exact in f64. For f32, the transform recognizes bounded sources
such as narrow loads, shifts, and masks. Mixed signedness is supported
when both inputs fit one common integer ordering. The rule preserves
operand evaluation order and checks the conversion's lane width.

The five AssemblyScript kernels cover a PCM threshold, signed pixel
adjustments against an unsigned reference, packed 24-bit depth,
coordinates in a double-precision path, and a scalar clock comparison
alongside a SIMD gain. The oracle exercises all six relations, both
operand orders, rounding boundaries, mismatched SIMD lane shapes,
and traps in either operand.

## Reproduce

```sh
arch=arm64
out=build/int-float-pairs/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/int-float-pairs/check-rule.mjs
  bun corpora/int-float-pairs/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" int-float-pairs
' sh "$arch"
atock -t bench -d 'as-simd: exact dynamic gates' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" int-float-pairs
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" int-float-pairs
```

Use `arch=x64` on AMD64. The capture compares stock SIMD, handwritten
SIMD, and the matched transform with cast-pair folding disabled.
It runs both module orders at 64 KiB and 1 MiB with aligned buffers
and buffers shifted by one byte.
