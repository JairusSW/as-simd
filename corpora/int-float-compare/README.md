# Integer predicates for integer-to-float conversions

The optimizer can move a constant comparison through an integer-to-float
conversion. The compiler computes the exact
midpoint between adjacent floating-point results and finds which
integers round to either side. It handles signed and unsigned inputs,
ties to even, NaN thresholds, infinity, and values outside the integer
domain. The emitted code keeps the input and comparison in the integer
domain and evaluates the original input once.

ARM64 and x64 speed profiles enable the pass for V8, JavaScriptCore,
and Wago. ARM64 JavaScriptCore defaults to scalar comparisons.
Signed vector conversions to FP32 remain opt-in on x64 Wago.
Set `AS_SIMD_INT_FLOAT_COMPARISONS=1` to enable the full pass, or
`AS_SIMD_INT_FLOAT_COMPARISONS=0` to disable it.

The transform supports scalar 32-bit and 64-bit integer inputs with
FP32 and FP64 results. It also handles the SIMD conversions from
`i32x4` to `f32x4` and from the low lanes to `f64x2`. For the latter,
the compiler compares the original 32-bit lanes and widens their masks.
Equality can become a single integer comparison or a bounded interval.
The rule composes with the existing affine and rounding passes.

The corpus includes a sensor counter, a signed display grid, two low
position lanes, and a scalar timestamp that gates a SIMD gain. The
oracle uses stock Wasm to check all conversion kinds, both operand
orders, boundaries around 2²⁴ and 2⁵³, and exactly-once trapping reads.

```sh
arch=arm64
out=build/int-float-compare/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/int-float-compare/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" int-float-compare
' sh "$arch"
atock -t bench -d 'as-simd: integer-conversion threshold predicates' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" int-float-compare
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" int-float-compare
```

Use `arch=x64` on AMD64. Phase 0 uses aligned buffers. Phase 1 shifts
them by one byte. The archive command replays the captured reports
and checks them against the original input and Wasm hashes.

## Results

These 1 MiB throughputs and ratios are geometric means across the
four kernels in direct pairs against stock SIMD. The automatic
profile enables every conversion for these measurements.

| Host | Engine | Aligned MiB/s | Aligned vs. stock | Shifted MiB/s | Shifted vs. stock |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 49,726 | 1.41× | 44,739 | 1.31× |
| M4 | JavaScriptCore | 49,742 | 1.30× | 48,519 | 1.27× |
| M4 | Wago | 40,784 | 1.81× | 33,027 | 1.47× |
| Ryzen 9 5950X | V8 | 30,285 | 2.37× | 28,970 | 2.43× |
| Ryzen 9 5950X | JavaScriptCore | 30,721 | 2.27× | 29,192 | 2.35× |
| Ryzen 9 5950X | Wago | 25,255 | 1.97× | 21,620 | 2.51× |

Across both sizes, 64 of 96 cases reached 1.5× stock SIMD and 91 met
or beat handwritten code. The aligned 1 MiB timestamp gate on Ryzen
JavaScriptCore reached 5.89× stock SIMD at 20,469 MiB/s and 5.97× the
matched as-simd control. The mixed gate uses a GP integer comparison
alongside its SIMD multiplication.

ARM64 JavaScriptCore left the three vector cases approximately even
with the matched control overall. The scalar timestamp gate improved
1.02–1.26× against that control. Ryzen Wago's signed grid gate reached
0.85–0.95× the matched control, so that conversion remains opt-in.
[Per-kernel reports and raw samples](results/).

`sh corpora/div-compare/run.sh verify "$arch" int-float-compare` checks
the default builds against the measured automatic or control code.
