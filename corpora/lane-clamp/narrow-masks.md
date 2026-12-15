# Comparing masks at the original lane width

An AssemblyScript map can widen both halves of a byte or halfword
vector, compare the widened lanes, and pack the comparison masks.
The transform can replace the full sequence with a comparison at the
original lane width. A matching pair of widened operands retains its
lane order. A constant limit must be representable in the original
lane width under the same extension. A tree of AND, OR, or XOR over
comparison masks can use the same fold.

The SIMD transform can expose a load to the stream scheduler when the
eliminated high half was the only read of its temporary. Live reads
keep their assignment. The SIMD-free transform applies the same
comparison rule before it lowers vector operations to packed words.

The corpus covers an unsigned luma threshold, signed PCM threshold,
two-input signed PCM comparison, and an equality mask for a color
key. Independent checks cover every byte and halfword encoding,
two-input threshold boundaries, overlapping buffers, and the
observable writes before a trap.

## Reproduce

```sh
atock -t build -d 'as-simd: narrow comparison masks' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  node transform/__tests__/wrapping-narrow.test.mjs
  sh corpora/lane-clamp/saturated-threshold.sh build narrow-masks
'
atock -t bench -d 'as-simd: narrow comparison masks' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/lane-clamp/saturated-threshold.sh measure narrow-masks
node corpora/lane-clamp/report-saturated-threshold.mjs --narrow-masks
```

`AS_SIMD_NARROW_MASKS=0` disables the rewrite. With the rewrite on,
`AS_SIMD_NARROW_MASK_LOCALS=0` keeps the temporary during native SIMD
scheduling. The runner times both controls, the original source
without the transform, and the handwritten direct comparisons.
