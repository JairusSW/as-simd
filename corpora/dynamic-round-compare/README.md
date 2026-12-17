# Exact rounding comparisons with runtime cutoffs

The [AssemblyScript fixtures](index.ts) compare dynamic whole-bin sensor
limits, arrival ticks, magnitude thresholds, and raster edges. The transform
uses the float value of the runtime cutoff to prove the comparison exact.
For an integral cutoff, `floor(x) < limit` and `floor(x) >= limit` can
compare `x` directly. The corresponding `ceil` rules apply to `<=` and
`>`. A nonnegative `trunc` can use the floor rules. The cutoff can be an
integer-to-float conversion, including conversions that round the source
integer to a different integer, or the result of a rounding operation.
These comparisons preserve NaNs, infinities, signed zeros, and operand
evaluation order.

With SIMD disabled, the speed profiles on AMD64 and ARM64 recognize
eligible two-input loops and compare scalar lanes directly. Each loop
packs its results into two GP words per output vector. The helper checks
the full spans before switching schedules. The ordinary loop handles
forward overlap, out-of-bounds accesses, or shared memory. Set
`AS_SIMD_WORD_ROUNDED_MASKS=0` to disable that loop, or
`AS_SIMD_ROUND_COMPARISONS=0` to disable native rounding comparisons.

## Results

These are geometric means for the four kernels at 1 MiB. Rates are for
aligned inputs. Ratio ranges include aligned and one-byte-offset inputs.
Native and SIMD-free ratios against stock SIMD come from separate pairs.
The previous SIMD-free control used the existing transform and boxed
fallback. The native control had rounding comparisons disabled.

| Host | Runtime | Native MiB/s | Native vs. stock | SIMD-free MiB/s | SIMD-free vs. prior fallback | SIMD-free vs. stock |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| Ryzen 5950X | V8 | 21,016 | 1.02–1.04× | 8,285 | 97–134× | 0.38–0.42× |
| Ryzen 5950X | JavaScriptCore | 21,292 | 1.17–1.25× | 7,992 | 85–116× | 0.42–0.46× |
| Ryzen 5950X | Wago | 20,006 | 1.57–2.02× | 4,832 | 82–112× | 0.52–0.65× |
| M4 Max | V8 | 37,883 | 1.00× | 15,785 | 135–141× | 0.42–0.44× |
| M4 Max | JavaScriptCore | 37,666 | 1.00× | 17,716 | 125–131× | 0.47–0.48× |
| M4 Max | Wago | 29,197 | 1.25–1.30× | 9,172 | 97× | 0.45–0.46× |

The isolated native rounding rule improved Wago's geometric mean by
about 4% on both hosts. Ryzen JavaScriptCore's timestamp gate improved
2–9% over the native control and 44% over stock SIMD at 1 MiB.
The [handwritten SIMD baseline](hand.ts) applies the same identities.
Ryzen Wago matched or exceeded it on each measured 1 MiB case.

## Reproduce

Use `arch=x64` on AMD64 or `arch=arm64` on the Mac. On Ryzen the timing
commands ran on logical CPU 2 with Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`. The capture includes both module orders, 64 KiB and 1 MiB
spans, the input and module hashes, and the checked reports.
The native sweep used `f2c3f59e` and the SIMD-free sweep used
`e5039235`. The current defaults reproduce those module hashes.

```sh
arch=arm64
atock -t test -- npm run build:transform
for swar in 0 1; do
  export AS_SIMD_DYNAMIC_ROUND_SWAR=$swar
  out=build/dynamic-round-compare/$arch
  if [ "$swar" = 1 ]; then out="$out/swar"; fi
  atock -t test -- sh corpora/div-compare/run.sh build "$arch" dynamic-round-compare
  atock -t test -- sh corpora/div-compare/run.sh verify "$arch" dynamic-round-compare
  atock -t bench -d 'as-simd: dynamic rounding comparisons' -e 6m -- sh -ec '
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
        sh corpora/div-compare/run.sh measure "$1" dynamic-round-compare
    done
  ' sh "$arch" "$out"
  sh corpora/div-compare/archive.sh "$arch" dynamic-round-compare
done
```

The [archived samples](results/) were replayed against both sets of
binaries. The independent oracle checks precision boundaries and scalar
operand effects, and the stream oracle checks overlap and trapping writes.
