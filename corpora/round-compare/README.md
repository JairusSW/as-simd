# Exact comparisons on rounded values

The transform can remove `floor`, `ceil`, `trunc`, or `nearest`
from constant-threshold comparisons. Each operation is monotone on
non-NaN inputs. The compiler
finds the first representable input whose rounded value crosses the
threshold. It preserves strict and inclusive comparisons, ties to
even, subnormals, infinities, both signed zeros, and unordered NaNs.

The ARM64 and x64 native speed profiles enable SIMD rounding comparisons
for V8, JavaScriptCore, and Wago. JavaScriptCore on x64 enables
`floor`, `ceil`, and `trunc` by default. Set
`AS_SIMD_ROUND_COMPARISONS=1` to enable all operations and scalar
comparisons, or set `AS_SIMD_ROUND_COMPARISONS=0` to disable the pass.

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

## Results

These 1 MiB rates and speedups are geometric means across the four
kernels in pairs against stock SIMD. The automatic profile enables
all four rounding operations for these measurements.

| Host | Engine | Aligned MiB/s | Aligned vs. stock | Shifted MiB/s | Shifted vs. stock |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 51,436 | 1.37× | 48,626 | 1.32× |
| M4 | JavaScriptCore | 51,339 | 1.10× | 48,722 | 1.07× |
| M4 | Wago | 46,563 | 1.83× | 35,196 | 1.37× |
| Ryzen 9 5950X | V8 | 29,019 | 2.00× | 28,908 | 1.77× |
| Ryzen 9 5950X | JavaScriptCore | 29,906 | 1.31× | 29,780 | 1.45× |
| Ryzen 9 5950X | Wago | 29,355 | 1.91× | 26,348 | 2.68× |

Across both sizes, 56 of 96 cases reached 1.5× stock SIMD and 90
met or beat handwritten code. The largest stock-SIMD gain was on
the aligned 64 KiB distance-bin kernel on Ryzen V8, at 3.05× and
42,987 MiB/s. The aligned 64 KiB nearest-even gate on Ryzen
JavaScriptCore was sensitive to run order against the matched control,
so that operation remains opt-in for the x64 JavaScriptCore profile.
[Per-kernel reports and raw samples](results/).

`sh corpora/div-compare/run.sh verify "$arch" round-compare` checks
the default builds against the measured code.

The transform also handles [comparisons against dynamic integral cutoffs](../dynamic-round-compare/).
