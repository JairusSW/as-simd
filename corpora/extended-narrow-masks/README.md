# Packed comparison masks

These five AssemblyScript kernels compare widened lanes and pack the
resulting masks into the original lane width. They cover PCM channel
limits, per-channel pixel keys, unsigned tests of sign-extended pixel
flags, and comparisons between a signed adjustment and an unsigned
reference.

Set `AS_SIMD_EXTENDED_NARROW_MASKS=1` on an optimized as-simd build.
The native pass combines the two comparisons at the original lane
width. It packs per-lane constants and handles thresholds outside the
input range. It can also remove an exact integer-to-float conversion as
part of the same rewrite. The SIMD-free transform folds mixed signed
and unsigned comparisons before lowering the resulting narrow comparison
and sign mask to integer words.

## Reproduce

```sh
arch=arm64
out=build/extended-narrow-masks/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/extended-narrow-masks/check-rule.mjs
  bun corpora/extended-narrow-masks/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" extended-narrow-masks
  AS_SIMD_MASK_SWAR_CAPTURE=1 sh corpora/div-compare/run.sh modules "$1" extended-narrow-masks
  mkdir -p "$2/swar/runner"
  cp "$2/runner/wago" "$2/swar/runner/wago"
' sh "$arch" "$out"
atock -t bench -d 'as-simd: packed comparison masks' -e 3m -- \
  sh corpora/extended-narrow-masks/capture.sh "$arch"
sh corpora/div-compare/archive.sh "$arch" extended-narrow-masks
AS_SIMD_MASK_SWAR_CAPTURE=1 sh corpora/div-compare/archive.sh "$arch" extended-narrow-masks
```

Use `arch=x64` on AMD64. The build needs the AssemblyScript dependencies,
Node, Bun, Go, wasm-tools, and the Wago checkout selected by `WAGO_DIR`.
The oracle checks 80 instruction shapes and covers all byte pairs,
representative halfwords, live operands, and trapping loads. The build
also checks overlap, unaligned accesses, and memory boundaries.

Each capture uses V8, JavaScriptCore, and Wago with buffers of 64 KiB and
1 MiB, both aligned and shifted by one byte. The stock build uses native
SIMD in both captures. The control, handwritten, and automatic builds
all use the mode of the capture. The native control can lower exact
integer-to-float comparisons on their own. The native automatic build
uses the combined rule for the PCM channel comparison.
