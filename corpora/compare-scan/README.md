# Grouped two-input mismatch scans

The ARM64 speed profile recognizes SIMD loops that compare two streams
and stop at the first differing block. It handles both a shared byte
index and two advancing pointers. It uses XOR and a single vector zero
test for each group of four blocks. The original comparison extracts
the exact mismatch when the group differs. Short inputs keep the
original loop. The first block can return before validation of the
full read spans, preserving mismatch results on inputs that would
trap later. Shared memory keeps the original loop.

The pass handles byte and UTF-16 common prefixes and scans for the
first changed fixed-size record. These standalone AssemblyScript
fixtures use ordinary SIMD intrinsics. The hand comparison uses
four-vector XOR groups with its own bounds check. `AS_SIMD_COMPARE_SCANS=0`
disables grouping. `AS_SIMD_COMPARE_SCANS=mixed` uses SIMD for the first
two blocks and 64-bit integer loads and XOR for the second two blocks.

## Apple M4 Max

The following rates count bytes from one input. These cases use two
identical 1 MiB spans filled from the pinned Twitter JSON payload,
so the entire span is compared. The speedups are against plain SIMD.

| Runtime | Byte prefix | UTF-16 prefix | Unchanged records |
| --- | ---: | ---: | ---: |
| V8 | 48,778 MiB/s · 1.85× | 47,719 MiB/s · 1.63× | 48,562 MiB/s · 1.17× |
| JavaScriptCore | 51,484 MiB/s · 2.13× | 51,882 MiB/s · 2.26× | 52,106 MiB/s · 1.19× |
| Wago | 50,153 MiB/s · 2.45× | 43,233 MiB/s · 2.13× | 41,324 MiB/s · 1.46× |

At 64 KiB, the byte prefix reached 2.49× on V8 and 2.58× on Wago,
and the UTF-16 prefix reached 2.89× on JavaScriptCore. The optimizer's
byte-prefix loop reached 0.96× to 1.11× the handwritten throughput
across those two sizes. For the 1 MiB case, Wago retained a 15–17% gap to
handwritten SIMD on UTF-16 and record scans. The mixed schedule did
improve on plain SIMD for the long prefixes. At 1 MiB it reached
approximately 80–96% of the all-SIMD schedule's throughput on those
prefix tests, so the ARM64 profile selects all SIMD.

The capture checks 64-byte, 64 KiB, and 1 MiB inputs, with the mismatch
at the start, at the midpoint, or absent. The correctness fixture
covers every mismatch position in each test span, overlapping and
unaligned inputs, live mismatches before an inaccessible page, and
trap order. The build validates all modules. The ARM64 V8 and
JavaScriptCore schedule uses the measured SIMD grouping.
The existing 24-program cohort also passed its output checks. Its three
ARM64 native SIMD modules were byte-identical with this pass enabled and
disabled.
[Raw samples, rates, and host snapshots](arm64-samples.tar.gz).

## End-relative indexing on Wago

For scans with two advancing pointers, the ARM64 Wago profile advances
both bases to the end of the complete groups and walks them with one
negative byte index. A zero index finishes the bulk loop. At a mismatch,
the index restores both pointers to the first block of the mismatching
group so the original loop can locate the exact byte or record.

On M4 Max with matching 1 MiB buffers, the Wago UTF-16 scan reached
50,384 MiB/s and the record scan reached 49,403 MiB/s. They were
1.20× and 1.21× the previous grouped schedule, and 1.01× and 1.00×
handwritten SIMD. At 64 KiB they gained 32% and 37% over the previous
schedule. The byte-prefix scan continued to use its shared byte index.
Wago cases with 64-byte spans or a mismatch in the first block ran
within about 1% of the previous schedule.

The `offset` experiment keeps one pointer live and reconstructs the
other from a fixed delta. It gained about 5% on the two 1 MiB Wago
cases. On V8 and JavaScriptCore, changing the two-pointer schedule
generally yielded small changes, so their defaults stay as measured
above.
[Cursor comparison samples and rates](arm64-cursor-samples.tar.gz).

Use `AS_SIMD_COMPARE_SCANS=simd` on ARM64 Wago to select the earlier
schedule, or `end-index` to test the end-relative schedule on another
runtime. The corpus uses the same three AssemblyScript exports. Its
additional live-address test checks both pointers after the bulk loop
and after a mismatch, including partial final groups. The default Wago
build matches the measured end-relative module byte for byte. All five
modules in the existing ARM64 24-program cohort remained byte-identical
after selecting the new Wago schedule.

## Scans written as full-lane equality

The same grouped loop recognizes `!all_true(eq(a, b))` with integer
SIMD lanes. It also recognizes loads saved in vector locals for the
mismatch handler. A successful group publishes the final loaded vectors
and advances both cursors. If the group contains a mismatch, the original
loop locates it and publishes its own loads. The optimizer requires the
equality lane width to be at least the `all_true` lane width. A comparison
on halfwords followed by a word-wide `all_true` can hide differing
halfwords, so that pattern keeps the original loop.

These rates are MiB/s of one input on M4 Max with matching spans. Each
number in parentheses is relative to plain SIMD using the same
full-lane equality source.

| Runtime | Matching span | Byte prefix | UTF-16 prefix | Unchanged records |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 65,403 (1.59×) | 67,710 (1.56×) | 66,909 (1.55×) |
| JavaScriptCore | 64 KiB | 62,208 (1.47×) | 62,409 (1.62×) | 60,240 (1.59×) |
| Wago | 64 KiB | 42,375 (1.77×) | 43,045 (1.85×) | 43,107 (1.84×) |
| V8 | 1 MiB | 50,381 (1.21×) | 50,575 (1.15×) | 50,727 (1.16×) |
| JavaScriptCore | 1 MiB | 50,305 (1.11×) | 51,859 (1.18×) | 51,841 (1.19×) |
| Wago | 1 MiB | 45,146 (1.72×) | 49,741 (1.73×) | 47,835 (1.81×) |

At 1 MiB with matching buffers, the grouped code was within 2% of
handwritten SIMD in all nine comparisons. A mismatch at the first block
was at most about 5% slower than plain SIMD across the tested sizes. The
correctness suite checks every position of a mismatch, memory traps, overlapping
spans, final vector locals, and the wider-reduction case. V8 and
JavaScriptCore use byte-identical automatic modules. The host was on AC
power with background VM and desktop activity.
[Raw samples, validated rates, and module hashes](arm64-all-true-samples.tar.gz).

```sh
npm run build:transform
sh corpora/compare-scan/build.sh all-true
export AS_SIMD_COMPARE_DIR=build/compare-scan-all-true
export AS_SIMD_COMPARE_PROFILES='plain control hand auto auto-wago'
node corpora/compare-scan/check.mjs "$AS_SIMD_COMPARE_DIR"
bun corpora/compare-scan/check.mjs "$AS_SIMD_COMPARE_DIR"
node corpora/compare-scan/check-live.mjs
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner="$AS_SIMD_COMPARE_DIR/wago-build"
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/compare-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped full-lane equality scans' -- \
  sh corpora/compare-scan/measure.sh build/twitter.min.json "$AS_SIMD_COMPARE_DIR/results" "$runner/wago" "$rev"
```

## Reproduction

```sh
npm run build:transform
sh corpora/compare-scan/build.sh
node corpora/compare-scan/check.mjs
bun corpora/compare-scan/check.mjs
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/compare-scan/twitter.min.json
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/compare-scan
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/compare-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: compare mismatch scans' -- \
  sh corpora/compare-scan/measure.sh "$out/twitter.min.json" "$out/results" "$out/wago-build/wago" "$rev"
```

For the cursor comparison, run `node corpora/compare-scan/check-live.mjs`
and repeat the measurement command with
`AS_SIMD_COMPARE_PROFILES='plain control hand simd offset end-index'`
in the environment and a different receipt directory.
