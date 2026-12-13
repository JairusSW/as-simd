# Inline 64-bit trailing-zero counts on ARM64 V8

On the measured ARM64 V8 build, TurboFan emits a helper call for `i64.ctz`.
The ARM64 V8 speed profile uses `64 - clz((x - 1) & ~x)` for the same
operation. The mask has ones below the first set bit, and an empty word
produces 64. The transform evaluates a load or effectful operand once.
The rule applies to ordinary AssemblyScript `ctz` with a 64-bit input,
including when compiling with SIMD disabled.

## M4 Max results

Rates are MiB/s. Ratios combine paired medians from two opposite process
orders. Standalone JSON scans count UTF-16 input bytes, and complete models
count UTF-8 source bytes. The M4 Max was on AC with background VM activity.

| Workload | Prior optimizer → inline count | Paired speedup |
| --- | ---: | ---: |
| Long-integer array validation | 8,468 → 9,975 | 1.185× |
| Standalone Twitter validation | 6,321 → 6,681 | 1.055× |
| Classic CITM Catalog minified validation | 1,950 → 2,153 | 1.096× |
| Classic Twitter minified validation | 3,740 → 3,931 | 1.050× |
| Classic Canada pretty validation | 2,435 → 2,490 | 1.031× |
| Classic Canada minified validation | 2,152 → 2,185 | 1.014× |
| SIMD-free Twitter UTF-8 → UTF-16 | 4,808 → 4,883 | 1.015× |

Complete Classic typed parsing stayed within 2% of the prior optimizer.
The largest paired UTF conversion change was a 3.3% gain for mixed-text
decoding. Both conversion directions and all Classic phases passed their
output checks. The production defaults reproduce the measured binaries.
[All workloads, raw samples, and host snapshots](results/arm64).

## Reproduce

Build the [Classic modules](../json-as/classic) with the pinned compiler
and Binaryen first. The prepare step stages utf-as `ed2a0b2` and uses the
same json-as revision and digit fixtures as the earlier Classic comparison.
`AS_SIMD_INLINE_CTZ64=0` selects the previous general lowering. The packed
first-lane corpus can also keep its original count with
`AS_SIMD_PACKED_LANE_COUNT=ctz`.

```sh
npm run build:transform
sh corpora/inline-ctz/run.sh prepare
for family in utf digits canada twitter citm_catalog; do
  sh corpora/inline-ctz/run.sh build "$family"
  sh corpora/inline-ctz/run.sh verify-default "$family"
done
sh corpora/inline-ctz/run.sh verify
out=build/inline-ctz/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 V8 inline zero counts' -- \
  sh corpora/inline-ctz/run.sh measure "$out"
node corpora/inline-ctz/report.mjs "$out"
```

Extract the raw archive into the results directory to replay the timings.
The reporter checks recorded input and module hashes against the local build.

## 32-bit count experiments

The ARM64 V8 helper also appears for `i32.ctz`. The same identity works
at 32 bits, including the empty value. `AS_SIMD_INLINE_CTZ32=1` inlines
every 32-bit count. `AS_SIMD_INLINE_CTZ32=halfword` limits the rewrite
to counts that directly consume an `i16x8.bitmask`. It preserves a
local assignment when the original program uses the mask elsewhere.
Both experiments retain the default 64-bit lowering.

| V8 on M4 Max | All 32-bit counts | Halfword bitmasks |
| --- | ---: | ---: |
| Long-integer JSON scan | +16.4% | +15.0% |
| Poet JSON scan | +8.2% | +6.1% |
| Mixed-number JSON scan | −2.6% | −3.8% |
| Classic Canada minified serialization | +5.5% | +1.1% |
| Classic CITM minified validation | −4.3% | −4.0% |

These are paired median ratios against the same 64-bit-only control.
Both schedules slowed CITM validation in both process orders, so both
remain opt-in. The blanket sweep also covers short text searches in
normal V8 and forced TurboFan, along with both SIMD-free UTF conversion
directions. The captures include host and power snapshots.

[All counts and short text searches](results/arm64-32) ·
[Halfword bitmask experiment](results/arm64-32-halfword)

To replay each archive, extract it into a separate results directory
and set `AS_SIMD_CTZ_WIDTH=32`. Set `AS_SIMD_CTZ_PROFILE=halfword` for
the halfword archive. These settings apply to the builder and reporter.

```sh
export AS_SIMD_CTZ_WIDTH=32
sh corpora/inline-ctz/run.sh prepare
for family in utf digits match canada twitter citm_catalog; do
  sh corpora/inline-ctz/run.sh build "$family"
done
sh corpora/inline-ctz/run.sh verify
out=build/inline-ctz32/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 V8 inline 32-bit counts' -- \
  sh corpora/inline-ctz/run.sh measure "$out"
node corpora/inline-ctz/report.mjs "$out"

export AS_SIMD_CTZ_PROFILE=halfword
for family in digits canada twitter citm_catalog; do
  sh corpora/inline-ctz/run.sh build "$family"
done
sh corpora/inline-ctz/run.sh verify
out=build/inline-ctz32/halfword-results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 V8 inline halfword-mask counts' -- \
  sh corpora/inline-ctz/run.sh measure "$out"
node corpora/inline-ctz/report.mjs "$out"
```
