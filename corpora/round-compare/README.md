# Exact comparisons on rounded values

Set `AS_SIMD_ROUND_COMPARISONS=1` to let the transform remove
`floor`, `ceil`, `trunc`, or `nearest` from constant-threshold
comparisons. Each operation is monotone on non-NaN inputs. The compiler
finds the first representable input whose rounded value crosses the
threshold. It preserves strict and inclusive comparisons, ties to
even, subnormals, infinities, both signed zeros, and unordered NaNs.

The rule supports FP32 and FP64 with individual SIMD lane constants.
When the existing arithmetic comparison passes are enabled, the
new boundary can propagate through scaling and offsets. The deadline
fixture distinguishes that composition from simply comparing with
the mathematically adjusted threshold. Its upper bound is one FP32
step above 3.875 because the intermediate addition rounds to even.

The benchmark exercises quantized gain, whole distance bins, a tick
deadline, and the display threshold of two mixed channels. It uses
stock AssemblyScript SIMD, the prior as-simd optimization pipeline,
handwritten bounds, and the automatic transform. The independent oracle
runs scalar and SIMD Wasm across edge inputs and trapping operands.

```sh
arch=arm64
out=build/round-compare/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/sqrt-compare/check-rule.mjs --rounding --ranges
  sh corpora/div-compare/run.sh build "$1" round-compare
' sh "$arch"
atock -t bench -d 'as-simd: rounding threshold comparisons' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" round-compare
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" round-compare
```

Use `arch=x64` on AMD64. Phase 0 uses aligned buffers and phase 1
shifts them by a byte. The archive command checks the reports by
replaying the samples against the input and Wasm hashes.
