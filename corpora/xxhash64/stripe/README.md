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
