# Difference gates without saturated arithmetic

A signed saturated difference has the same sign and zero test as
the exact difference. A signed comparison of that difference with zero
therefore becomes a comparison of the original samples. An unsigned
saturated difference is zero exactly when the left sample is less
than or equal to the right sample. Its nonzero test becomes an
unsigned greater-than comparison.

The transform applies the rule to byte and halfword lanes in both
native SIMD and SIMD-free builds. It keeps the two original operand
evaluations in order. The guarded map-fusion test also covers a
two-pass image operation that first stores a difference plane and
then overwrites it with a mask. On safe spans, forwarding the
intermediate lets the fused loop compute the comparison directly.
Overlapping or potentially trapping spans use the original path.

The AssemblyScript corpus has unsigned luma, signed pixel equality,
signed PCM, and unsigned depth masks. The oracle checks every
ordered byte pair and every halfword against boundaries and its
complement. It also checks unaligned overlapping output and the write
before an input trap.

The hand-written comparison builds use the same transform profiles as
the generated comparison builds. The stock SIMD build uses plain ASC
and the original saturated differences.

## Reproduce

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: build difference gates' -- sh -eu -c '
npm run build:transform
node transform/__tests__/saturated-threshold.test.mjs
sh corpora/lane-clamp/saturated-threshold.sh build difference-gates
'
python3 ~/benchmark-lock.py --wait --owner 'as-simd: difference gate comparisons' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure difference-gates
node corpora/lane-clamp/report-saturated-threshold.mjs --gates
```
