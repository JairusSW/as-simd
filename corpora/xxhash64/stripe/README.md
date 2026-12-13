# Whole-hash XXH64 stripe scheduling

XXH64 updates four independent accumulators for each 32-byte input stripe.
The previous transform keeps these accumulators in GP registers and advances
the input once per stripe. The x64 Wago profile now groups two stripes and
uses fixed load offsets within each group. It checks the full input span
before taking the grouped path and leaves at least one stripe for the
original loop. The matcher checks the two loads, the forward byte cursor,
and the unsigned remaining-byte backedge. It works on the existing
AssemblyScript vector code independently of the hash constants.

The handwritten experiments compare scalar preloading, unrolling by two and
four, vector loads with scalar arithmetic, and SIMD premultiplication with
scalar rotates. The same build compares the original SIMD, previous
transform, and handwritten GP loop. SIMD premultiplication and scalar
preloading did not reach the grouped Wago throughput. V8 and JavaScriptCore
stayed near their prior 64 KiB throughput with unrolling and retain their
existing scalar loop.

## Complete hash throughput

Rates are MiB/s of input on the Ryzen 7 7800X3D at `hub@hub`. Each figure
combines the medians from opposite module orders.

| Runtime and size | Plain SIMD | Previous transform | Handwritten two stripes | Automatic two stripes |
| --- | ---: | ---: | ---: | ---: |
| Wago, 256 B | 635 | 648 | 668 | 670 |
| Wago, 64 KiB | 10,448 | 12,642 | 16,757 | 16,847 |
| Wago, 1 MiB | 11,070 | 13,598 | 17,999 | 18,536 |
| V8, 64 KiB | 8,632 | 18,076 | 17,983 | |
| JavaScriptCore, 64 KiB | 6,535 | 18,211 | 18,163 | |

The V8 and JavaScriptCore control rates are from the matched two-stripe
comparisons. Their plain SIMD rates are from separate paired processes.
Wago also ran the automatic four-stripe variant, which reached 16,838 MiB/s at
64 KiB and 18,615 MiB/s at 1 MiB. Two stripes remain the default because
they emit a smaller loop body and gave comparable throughput. The automatic
two-stripe build reached 1.61× plain SIMD at 64 KiB and 1.67× at 1 MiB.
[Wago 64 KiB samples](../../results/hub-xxh-stripe-wago-65536-forward.jsonl),
[Wago 1 MiB samples](../../results/hub-xxh-stripe-wago-1048576-forward.jsonl),
[V8 samples](../../results/hub-xxh-stripe-node-unroll2-65536-forward.jsonl),
[JavaScriptCore samples](../../results/hub-xxh-stripe-bun-unroll2-65536-forward.jsonl).

## Reproduce

Build with AssemblyScript 0.28.20 and the [pinned Twitter fixture](../../README.md#build-the-24-standalone-programs).
The digest check uses the existing libxxhash oracle across 1,194 seeded
and unaligned inputs. The transform check exercises both group sizes,
live-out accumulators, ineligible strides, and memory-boundary traps.
Build the [Wago stream runner](../../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  python3 corpora/xxhash64/stripe/build.py x64 "$engine"
done
node transform/__tests__/word-recurrence.test.mjs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete XXH64 stripes' -- \
  sh corpora/xxhash64/stripe/measure.sh x64 build/twitter.min.json build/xxh-stripe/results "$WAGO_RUNNER"
node corpora/xxhash64/stripe/report.mjs x64 build/twitter.min.json build/xxh-stripe/results '' wago
```

Set `AS_SIMD_WORD_RECURRENCE_STRIPES=0` to compare against the previous
transform. Explicit settings `2` and `4` enable those widths for
experiments. To verify the archived samples, replace the last three
reporter arguments with `corpora/results hub-xxh-stripe- wago`.

## Issuing input multiplies ahead of the recurrence

The `pipeline` suite compares the complete XXH64 digest with two- and
four-stripe groups. The new schedules issue independent input products
for a group before updating its four accumulators. `early2` and `early4`
use GP arithmetic for all four products. `mixed2` and `mixed4` use one
SIMD pair and two GP words for the products in each stripe. Both retain
GP state for the accumulator updates. The full-span check allows those
loads to move while preserving the original loop on a potentially
trapping input.

On M4 Max, early multiplication gained at most 4.1% at 64 KiB and did
not consistently improve the whole hash across sizes. Mixed products
lost 13–17% on JavaScriptCore at 64 KiB and 1 MiB. The production stripe
schedule remains the same. All variants matched libxxhash on 1,194
seeded and unaligned cases per build. Timing ran on AC with background
activity. [Raw samples and rates](results/arm64-pipeline).

## Automatic lowering for one to four vector states

The transform recognizes one to four independent 64-bit vector
recurrences at the start of a counted loop. It splits each vector into
GP accumulators and restores the vector state and the pre-rotation sums
on exit. It checks the loop's state and scratch locals for conflicts and
retains shared-memory loops. The stripe scheduling rule still requires
exactly two vectors and a canonical 32-byte input stripe.

The stereo and multichannel sample tags exercise one and three state
vectors with the XXH64 round arithmetic. The fixture also contains a
handwritten GP implementation. The following M4 Max rates are in MiB/s
at 65,520 bytes, against plain SIMD.

| Runtime | Stereo sample tag | Multichannel sample tag |
| --- | ---: | ---: |
| V8 | 3,643 → 11,670 (3.20×) | 10,066 → 31,550 (3.13×) |
| JavaScriptCore | 2,454 → 11,085 (4.52×) | 7,372 → 31,025 (4.21×) |
| Wago | 3,784 → 10,869 (2.87×) | 9,962 → 23,454 (2.35×) |

The automatic variants were within 2.4% of handwritten GP at this size.
Checks compare both tags with independent BigInt arithmetic across
short, unaligned, and trapping inputs. The build verifies that the
ordinary optimizer emits the measured Wasm byte for byte when the
recurrence switch is unset. Timing ran on AC with background activity.
[Sources](signals.ts) · [Raw samples and rates](results/arm64-signal-tags).

For either M4 suite, use the stream runner at Wago revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0` and export that revision as
`WAGO_STREAM_REVISION`. Export `AS_SIMD_XXH_STRIPE_SUITE=pipeline` before
running the earlier build, measurement and report commands with `arm64`
and a separate results directory. To reproduce the tag suite, use:

```sh
npm run build:transform
export AS_SIMD_XXH_STRIPE_SUITE=signal-tags
out=build/xxh-signal-tags/results
sh corpora/xxhash64/stripe/build-signals.sh arm64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signal sample tags' -- \
  sh corpora/xxhash64/stripe/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_RUNNER"
node corpora/xxhash64/stripe/report.mjs arm64 build/twitter.min.json "$out" '' wago
```

## Single-instruction rotates in SIMD-free builds

Once scratch privatization exposes GP locals, the transform combines
complementary shifts of the same word into a scalar rotate. It keeps
the first operand's assignments and any trapping loads. A function
that uses this rewrite gets a second local optimization pass to
expose rotations whose operands were still split across temporaries.
The XXH64 hot loop now uses a scalar rotate for each of the four
accumulators. Set `AS_SIMD_SCALAR_ROTATES=0` to isolate the change.

At 1 MiB on M4 Max, rates in MiB/s are from the matched pairs in each
column. Wago measures each of the four builds in both orders.

| Runtime | Previous SWAR → automatic | Plain SIMD → automatic | Handwritten GP → automatic |
| --- | ---: | ---: | ---: |
| V8 | 23,412 → 23,590 | 7,433 → 23,926 | 23,564 → 23,622 |
| JavaScriptCore | 23,290 → 22,907 | 5,040 → 22,678 | 23,072 → 23,087 |
| Wago | 18,267 → 22,786 | 7,584 → 22,786 | 22,567 → 22,786 |

The Wago gain over the prior packed path was 17.6% at 64 KiB and
24.7% at 1 MiB. V8 and JavaScriptCore were within 2% of their prior
rates at 1 MiB. All builds matched libxxhash on 1,194 seeded and
unaligned inputs per configuration. The M4 ran on AC with active
background VMs. [All three sizes](results/arm64-fallback-rotate/arm64-summary.txt),
[raw samples and module hashes](results/arm64-fallback-rotate/arm64.tar.gz).

Reproduce using the original Wago revision pinned by
`corpora/json-as/digit-runs/build-wago.sh`.

```sh
npm run build:transform
export AS_SIMD_XXH_STRIPE_SUITE=fallback-rotate
root=build/xxh-stripe-fallback-rotate
for engine in v8 jsc wago; do
  python3 corpora/xxhash64/stripe/build.py arm64 "$engine"
done
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: XXH64 scalar rotates' -- \
  sh corpora/xxhash64/stripe/measure.sh arm64 build/twitter.min.json "$root/results/arm64" "$root/wago-build/wago"
node corpora/xxhash64/stripe/report.mjs arm64 build/twitter.min.json "$root/results/arm64" '' wago
```

To replay an archive, extract it and pass its `arm64` directory to
the reporter in place of the fresh capture directory.

Extract the raw archives into the results directories to replay the
timings against the rebuilt Wasm.

## Keeping the SIMD-free accumulators in integer locals

The fallback suite builds complete XXH64 digests from the same SIMD source
with native SIMD, the compatibility polyfill, and two optimized packed-word
profiles. The control enables the same packed passes but disables lane
replacement lowering. The handwritten GP build preloads four scalar words
and updates four scalar accumulators.

Replacing a constant lane can now seed two packed local words directly.
The existing helper lowering keeps the multiply, add, and constant shifts
in those locals across the stripe loop. This removes four calls per 32-byte
stripe in the packed control. Privatizing scratch also removes scratch
global accesses from the loop. The private-scratch pass checks the complete
module for observable accesses before removing them.

M4 Max throughput in MiB/s at 64 KiB. JavaScript rates combine medians
from opposite process orders in same-control pairs. Wago rotates all
variants in each process. The host was on AC with active background VMs.

| Runtime | Plain SIMD | Polyfill | Packed control | Packed with lane lowering | Packed with private scratch | Handwritten GP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 7,022 | 61 | 266 | 5,428 | **22,646** | 22,820 |
| JavaScriptCore | 5,083 | 72 | 331 | 22,427 | **22,607** | 22,292 |
| Wago | 7,225 | 54 | 255 | 14,089 | **15,952** | 19,646 |

The private-scratch build reached 3.23×, 4.45×, and 2.21× plain SIMD,
respectively. V8 needed private scratch to exceed plain SIMD. JavaScriptCore
was already close to handwritten GP after lane lowering. Wago remained
19% below handwritten GP. The packed hot loop still implements the four
rotates as shifts and ORs. All variants match libxxhash on 1,194 seeded and
unaligned inputs per module. [Raw samples and rates](results/arm64-fallback).

At `-O3` with SIMD disabled, the transform selects this profile for sources
with 64-bit lane replacement and multiplication. The builder checks that
the default settings emit the measured private-scratch modules byte for byte.
`AS_SIMD_WORD_LANE_INSERT=0` disables constant-lane lowering. Use the same
Wago revision and runner as above to reproduce:

```sh
npm run build:transform
export AS_SIMD_XXH_STRIPE_SUITE=fallback
export WAGO_STREAM_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/xxh-stripe-fallback/results
for engine in v8 jsc wago; do
  python3 corpora/xxhash64/stripe/build.py arm64 "$engine"
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: XXH64 fallback' -- \
  sh corpora/xxhash64/stripe/measure.sh arm64 build/twitter.min.json "$out" "$WAGO_RUNNER"
node corpora/xxhash64/stripe/report.mjs arm64 build/twitter.min.json "$out" '' wago
```
