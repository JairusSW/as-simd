# Integer predicates for integer-to-float conversions

Set `AS_SIMD_INT_FLOAT_COMPARISONS=1` to move a constant comparison
through an integer-to-float conversion. The compiler computes the exact
midpoint between adjacent floating-point results and finds which
integers round to either side. It handles signed and unsigned inputs,
ties to even, NaN thresholds, infinity, and values outside the integer
domain. The emitted code keeps the input and comparison in the integer
domain and evaluates the original input once.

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
