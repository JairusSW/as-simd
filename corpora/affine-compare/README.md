# Fusing floating-point calibration and threshold tests

The transform can propagate comparison bounds through constant
additions, subtractions, multiplications, and already supported
divisions and square roots. Each step uses the rounding boundary of
that operation and operand width. For example, a calibrated IQ
magnitude can use one comparison on the squared magnitude while
retaining the original sum of the two squares.

Native SIMD speed profiles enable this rule on ARM64 for V8 and Wago
and on x64 for V8, JavaScriptCore, and Wago. Set
`AS_SIMD_AFFINE_COMPARISONS=1` to enable it explicitly or
`AS_SIMD_AFFINE_COMPARISONS=0` to disable it.

For a scalar or portable build, set `AS_SIMD_DIV_COMPARISONS=1` and
`AS_SIMD_SQRT_COMPARISONS=1` as well to propagate through those operations.

This corpus covers a calibrated IQ magnitude, a sensor gain and offset,
and a binary64 distance with a reversed axis. Stock SIMD uses the same
AssemblyScript source with the transform omitted. The matched control
has the existing division and square-root passes enabled. The
handwritten profiles compare their inputs against independently verified
cutoffs. The oracle covers exceptional values, trap order, and both
FP32 and FP64, including scalar comparisons.

```sh
arch=arm64
out=build/affine-compare/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/sqrt-compare/check-rule.mjs --affine
  sh corpora/div-compare/run.sh build "$1" affine-compare
' sh "$arch"
atock -t bench -d 'as-simd: chained calibration comparisons' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" affine-compare
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" affine-compare
```

On AMD64 use `arch=x64`. Phase 0 uses aligned buffers and phase 1 shifts
them by one byte. The archive script regenerates the reports from the
captured samples and checks them against the input and Wasm hashes.

## Results

These 1 MiB rates and speedups are geometric means across the three
kernels in pairs against stock SIMD.

| Host | Runtime | Aligned MiB/s | Aligned speedup | Shifted MiB/s | Shifted speedup |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 48,263 | 2.63× | 46,134 | 2.58× |
| M4 | JavaScriptCore | 48,830 | 1.97× | 47,305 | 2.02× |
| M4 | Wago | 42,635 | 1.97× | 32,562 | 1.53× |
| Ryzen 9 5950X | V8 | 23,525 | 3.61× | 22,425 | 3.43× |
| Ryzen 9 5950X | JavaScriptCore | 23,378 | 2.29× | 23,387 | 2.33× |
| Ryzen 9 5950X | Wago | 19,686 | 2.37× | 17,412 | 2.84× |

All 72 cases beat stock SIMD, 68 reached 1.5×, and 69 met or beat
handwritten code. The largest gain was 4.90× on the shifted 64 KiB
sensor stream on Ryzen V8, reaching 44,203 MiB/s. The aligned 1 MiB
sensor case on M4 JavaScriptCore reached 0.86× the matched as-simd
control, so the rule stays opt-in for that ARM64 profile.
[Per-kernel reports and raw samples](results/).

`sh corpora/div-compare/run.sh verify "$arch" affine-compare` checks
that each default profile emits its selected measured module.
