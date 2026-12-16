# Tagged byte lookups

The composed-index transform tracks the possible high nibbles of lookup
indices through byte comparisons, Boolean operations, bit selection, and
byte shuffles. It uses the relaxed opcode only when every possible
index is in 0–15 or 128–255, where the strict and relaxed instructions
have identical results. The module must already enable Relaxed SIMD.
[WebAssembly swizzle semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-ivrelaxed-swizzle-lane).

The corpus uses ordinary AssemblyScript swizzles for palette mapping
with a level cutoff, a separate opacity plane, and mask-based selection.
`plain` and `control` retain strict swizzles, and `hand` spells the
relaxed opcode directly. `auto` uses the transform to prove the same
rewrite. The build checks the emitted opcodes, unaligned and overlapping
buffers, block tails, and writes before trapping at memory boundaries.

```sh
atock -t build -- npm run build:transform
atock -t test -- sh corpora/tagged-lookup/composed.sh build
atock -t bench -d 'as-simd: composed palette indices on AMD64' -- \
  sh corpora/tagged-lookup/composed.sh measure
out=build/tagged-composed/x64
for phase in 0 1; do
  AS_SIMD_PAIRED_PHASE="$phase" node corpora/tagged-lookup/composed-report.mjs "$out/phase-$phase" "$out"
done
```

Set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` on the build command when
preparing the Wago runner for Linux from another host.
