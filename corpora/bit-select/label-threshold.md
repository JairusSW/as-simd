# Thresholds over selected labels

A pipeline can select between two constant labels with `v128.bitselect`
and immediately compare the selected label with a cutoff. When the
selection mask contains only whole-lane zeros or ones, as-simd evaluates
the comparison on the two labels at compile time. If they give opposite
answers, the result is the original mask or its complement. The mask
still runs exactly once. This works for signed and unsigned integer
comparisons on 8-, 16-, and 32-bit lanes.

A byte predicate cannot select whole halfwords. When the two labels
differ only in the sign bit, the transform can test that bit directly
with any mask. Other partial masks keep the original expression. When
both label comparisons give the same answer, the original expression
preserves any trapping load in the mask.

The AssemblyScript corpus includes a pixel confidence map, a signed
audio status test, and a field range validator. It builds stock SIMD,
handwritten SIMD, and as-simd with the fusion enabled and disabled.
It also builds the direct SIMD-free polyfill and both SIMD-free optimizer
profiles. The build checks tails, unaligned addresses, overlap, and
memory-boundary behavior.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/bit-select/label-threshold.sh build "$arch"
atock -t bench -d 'as-simd: label threshold fusion' -e 5m -- \
  sh corpora/bit-select/label-threshold.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-label-threshold.mjs "build/label-threshold/$arch" "$phase"
done
```

Use `arch=x64` on AMD64. The report checks the payload, module hashes,
buffer placement, and both module orders. Set
`AS_SIMD_SELECTED_LABEL_THRESHOLD=0` to isolate the rewrite in another build.
