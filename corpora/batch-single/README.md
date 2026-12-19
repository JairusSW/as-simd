# Batched counts for SIMD scanners

Eleven programs in the [24-program cohort](../README.md) count byte
classes such as JSON escapes, CSV delimiters, and UTF-8 code-point starts.
Their AssemblyScript loops use `popcnt(i8x16.bitmask(...))`. The
transform keeps each predicate in a SIMD register, subtracts it from a
vector accumulator, and widens and sums after 128 vectors. The original
schedule handles short buffers and the remainder.

The matcher handles Boolean combinations of lane masks. It expands
arbitrary sign bits before accumulation and checks that the scalar mask
has no additional bits above the 16 lanes. It also checks that no load
or predicate depends on the running count. Each byte lane receives at
most 128 increments. The batch keeps the pointer arithmetic modulo
Wasm32 and preserves the load order. The build verifies that only the
eleven scanner bodies change.

The [handwritten batch](hand-batch.ts) uses its own SIMD predicates
and four accumulators. The oracle covers all-match lanes, unaligned
addresses, exact memory boundaries and tails around the batch size.
It checks live vector and scalar locals, wrapping counts and unsafe
cases that keep the original loop.

## M4 Max throughput

Rates are geometric means in MiB/s of input at 64 KiB across the eleven
scanners. JavaScript rates combine opposite execution orders using a
shared control in separate comparisons. Wago times all profiles in
each process. The M4 ran on battery with background virtualization and
compilation activity.

| Runtime | Plain SIMD | Handwritten batch | Prior transform | Selected batch |
| --- | ---: | ---: | ---: | ---: |
| V8 | 6,681 | 22,685 | 17,776 | 47,047 |
| JavaScriptCore | 5,952 | 35,312 | 15,571 | 47,416 |
| Wago | 6,838 | 20,335 | 29,269 | 34,585 |

The ARM64 V8 and JavaScriptCore profiles select four accumulators. Wago
selects eight. Compared with their previous profiles, those choices
improved the eleven-scanner geometric mean by 2.65×, 3.05×, and 1.18×
at 64 KiB. The respective gains at 1 MiB were 2.64×, 3.07×, and 1.23×.
At 1 KiB the scanner means stayed within 1%.

Across all 24 programs at 64 KiB, the selected profiles reached
2.67× plain SIMD on V8, 3.29× on JavaScriptCore, and 2.60× on Wago.
The number of programs reaching 1.5× was 11, 20, and 13, respectively.
[Raw M4 measurements](results/arm64).

## Ryzen throughput

The first Ryzen sweep used the same eleven scanners, with these geometric
means at 64 KiB, in MiB/s.

| Runtime | Plain SIMD | Handwritten batch | Prior transform | Four accumulators |
| --- | ---: | ---: | ---: | ---: |
| V8 | 11,524 | 12,763 | 34,614 | 37,239 |
| JavaScriptCore | 12,124 | 32,425 | 34,997 | 35,849 |
| Wago | 10,806 | 20,234 | 26,629 | 24,777 |

On x64, the ordinary bitmask and scalar popcount are relatively cheap.
The unrestricted schedule also expands the sign bits of saturating
arithmetic before accumulating them. JSON escape counting uses this
pattern and lost throughput on all three Ryzen engines in the first
sweep. [Raw Ryzen measurements](results/x64).

The x64 V8 and JavaScriptCore profiles select `simple`, which batches
only masks that already have whole-byte lanes. At 64 KiB, their scanner
means rose from 34,788 to 39,576 MiB/s and from 35,231 to 38,712 MiB/s,
respectively. Across all 24 programs those changes gained 6.2% and 4.2%
over the previous profiles. JSON escape throughput was within 1% of
the prior control. The JavaScriptCore Base64 and URI scanners lost
about 5% and 4% at 64 KiB. AMD64 Wago uses its per-vector schedule.

The target-independent portable speed profile now selects eight
accumulators and complement counting for eligible byte inequalities.
Across the 11 scanners at 1 MiB, it improves 2.68×, 3.09×, and 1.26× on
M4 V8, JavaScriptCore, and Wago; AMD64 V8 and JavaScriptCore improve
1.16× and 1.09×. AMD64 Wago is 0.98× the previous portable module.
The [full six-engine capture and tradeoffs](../cohort/README.md#portable-scanner-batching-default)
include both 64 KiB and 1 MiB comparisons. The architecture- and
engine-tuned defaults above are unchanged.

The opt-in `compare` variant turns saturating sign predicates into
ordinary comparisons before batching. On V8, it raised the JSON
escape result from 55% of the prior control in the first sweep to
96% in the follow-up. [Ryzen predicate follow-up](refine-results).

## Counting nonmatches

When a batch counts a byte inequality, the ARM64 V8, JavaScriptCore, and
Wago profiles count equality instead and subtract from the batch size once.
The build verifies that only the URI and Base64 scanners change in the
24-program cohort. Their 1 MiB rates on M4 Max were:

| Engine | Scanner | Prior as-simd | Selected as-simd | Gain |
| --- | --- | ---: | ---: | ---: |
| V8 | URI unreserved | 29,483 MiB/s | 33,535 MiB/s | 13.7% |
| V8 | Base64 alphabet | 29,641 MiB/s | 33,722 MiB/s | 13.8% |
| JavaScriptCore | URI unreserved | 29,395 MiB/s | 33,485 MiB/s | 13.9% |
| JavaScriptCore | Base64 alphabet | 29,488 MiB/s | 33,506 MiB/s | 13.6% |
| Wago | URI unreserved | 28,903 MiB/s | 32,754 MiB/s | 13.3% |
| Wago | Base64 alphabet | 28,456 MiB/s | 32,064 MiB/s | 12.7% |

The 64 KiB pairs gained 12–14%. [V8 and JavaScriptCore](misses-results/arm64),
[Wago](misses-results/arm64-wago).
The x64 V8 and JavaScriptCore profiles also select this schedule. At
1 MiB, Ryzen V8 reached 20,919 MiB/s for URI scanning and 21,009 for
Base64, gains of 12.3% and 11.8%. JavaScriptCore reached 18,552 and
18,749 MiB/s, gains of 9.7% and 10.0%. [Ryzen samples](misses-results/x64).
Set `AS_SIMD_BATCH_COUNT_MISSES=0` to restore the former schedule or
`1` to measure the equality-based schedule on other profiles.

```sh
arch=arm64
out=build/batch-single-misses/results-$arch
sh corpora/batch-single/build.sh "$arch" misses
atock -t bench -d 'as-simd: count nonmatches' -e 10m -- \
  sh corpora/batch-single/measure.sh "$arch" build/twitter.min.json "$out" - --misses 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

To run the Wago pair, reuse the ARM64 modules from the build above. The
cohort runner calls the prior optimized control `plain` in this comparison.

```sh
export AS_SIMD_COHORT_DIR=build/batch-single-misses/arm64/wago
out=build/batch-single-misses/results-arm64-wago
atock -t bench -d 'as-simd: Wago count nonmatches' -e 10m -- \
  sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$out" wago "$WAGO_RUNNER"
node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out" wago
```

## Reproduce

Use the [pinned compiler and Twitter fixture](../README.md#build-the-24-standalone-programs)
and build the [Wago stream runner](../stream-order#reproduce) at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.
Set `AS_SIMD_BATCH_SINGLE=0` to reproduce the prior transformed control
or to rebuild historical corpus experiments with this rule disabled.
Set `AS_SIMD_BATCH_COUNT_MISSES=0` when rebuilding the earlier width sweep.
Set it to `2`, `4`, or `8` to force the corresponding width.
The `simple` and `compare` modes use four accumulators.

```sh
npm run build:transform
arch=arm64
input=build/twitter.min.json
out=build/batch-single/results
sh corpora/batch-single/build.sh "$arch"
atock -t bench -d as-simd-batch-single -e 10m -- \
  sh corpora/batch-single/measure.sh "$arch" "$input" "$out" "$WAGO_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$input" "$out" > build/batch-single/rates.jsonl
node corpora/batch-single/summary.mjs build/batch-single/rates.jsonl
```

Use `arch=x64` on Hub. The default uses 1 KiB, 64 KiB, and 1 MiB.
The reporter checks input and Wasm hashes, all 24 program receipts
per comparison, and the medians from both execution orders. Use
`corpora/batch-single/results/$arch` as the report directory to verify
the archived measurements.

After building the main x64 variants, run
`sh corpora/batch-single/build.sh x64 refine` for the predicate
experiments. Pass `--refine` after the runner path in the measurement
command and give the reporter that capture directory.

To summarize the selected profiles, supply the main report and the
predicate follow-up report to `summary.mjs` in that order. The main
report can include receipts for both architectures.
