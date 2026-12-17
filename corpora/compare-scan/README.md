# Grouped SIMD mismatch scans

The ARM64 speed profile recognizes SIMD loops that compare two streams
and stop at the first differing block. It handles both a shared byte
index and two advancing pointers. It uses XOR and a single vector zero
test for each group of four blocks. The original comparison extracts
the exact mismatch when the group differs. Short inputs keep the
original loop. The first block can return before validation of the
full read spans, preserving mismatch results on inputs that would
trap later. Shared memory keeps the original loop.

The same grouping handles ASCII probes written as signed byte
comparisons against zero. It ORs the raw input vectors and checks
their sign bits once per group. For comparisons followed by a
different-width bitmask, the pass preserves which signed lanes the
mask observes. The sign-scan fixtures cover both operand orders and
an early match before an inaccessible group.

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

## Scans against invariant patterns

The ARM64 backends also group one sequential stream compared against a
constant SIMD vector or an invariant template. The transform recognizes
the short-circuit full-vector guard used by the json-as indentation
cursor. The first comparison runs before the bulk memory check. A
differing group returns to the ordered loop to find the exact byte,
UTF-16 unit, or record. Wago uses an end-relative cursor while V8 and
JavaScriptCore advance the original pointer.

The rates below count MiB/s from the scanned input on an M4 Max. Each
number in parentheses is relative to plain SIMD on the same source.

| Runtime | Matching span | Byte pattern | UTF-16 spaces | Fixed records |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 103,331 (3.92×) | 104,206 (2.16×) | 100,551 (2.14×) |
| JavaScriptCore | 64 KiB | 98,714 (4.16×) | 99,164 (2.00×) | 99,271 (1.98×) |
| Wago | 64 KiB | 64,788 (3.52×) | 63,902 (2.49×) | 64,690 (2.47×) |
| V8 | 1 MiB | 91,062 (3.53×) | 94,910 (1.95×) | 96,900 (1.94×) |
| JavaScriptCore | 1 MiB | 96,404 (4.02×) | 97,014 (1.89×) | 99,845 (1.87×) |
| Wago | 1 MiB | 88,909 (4.39×) | 85,346 (2.94×) | 83,316 (2.93×) |

At 1 MiB the three automatic scans reached 1.00–1.30× handwritten
throughput on V8, 1.00–1.02× on JavaScriptCore, and 1.88–1.94× on
Wago. Short spans and first-block mismatches reached 0.93–1.02× plain
SIMD. The host was on AC power with background VM and desktop activity.
The five modules for the unchanged 24-program corpus rebuilt byte for
byte and passed their output checks.

The pinned json-as cursor passed direct checks with grouping enabled
and disabled, including long indentations, every UTF-16 value in each
lane, clipped spans, and traps. The full minified Twitter JSON input
matched the reference output. Validation and quoting were within 1% of
the compare-scan-disabled control on V8 and JavaScriptCore. That input
has no long indentations in its JSON structure.
[Samples, input and module hashes, and host snapshots](arm64-constant-samples.tar.gz).

```sh
npm run build:transform
sh corpora/compare-scan/build.sh constant
export AS_SIMD_COMPARE_DIR=build/compare-scan-constant
node corpora/compare-scan/check-constant.mjs
export AS_SIMD_COMPARE_PROFILES='plain control hand auto auto-wago'
bun corpora/compare-scan/check-constant.mjs
AS_SIMD_JSON_SPACE_REVISION=4bbe5d86a339419289c652954e5c192b98e537f6 node corpora/json-as/space-exit/check.mjs
node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.alloc(65536, Buffer.from([32, 0])))' "$AS_SIMD_COMPARE_DIR/spaces.utf16le"
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner="$AS_SIMD_COMPARE_DIR/wago-build"
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/compare-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: invariant-pattern scans' -- \
  sh corpora/compare-scan/measure.sh "$AS_SIMD_COMPARE_DIR/spaces.utf16le" "$AS_SIMD_COMPARE_DIR/results" "$runner/wago" "$rev"
```

For the whole-document comparison, use the json-as revision above in
the adjacent `json-as` checkout. Set `engine` to `v8` with `runtime=node`
or `jsc` with `runtime=bun` and run the same pair of builds.

```sh
engine=v8
runtime=node
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
for variant in ungrouped grouped; do (
  unset AS_SIMD_COMPARE_SCANS
  if [ "$variant" = ungrouped ]; then export AS_SIMD_COMPARE_SCANS=0; fi
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
    node_modules/.bin/asc corpora/json-as/index.ts --config none --enable simd \
    --transform ../json-as/transform --transform ./transform --exportRuntime -O3 \
    -o "$AS_SIMD_COMPARE_DIR/json-$engine-$variant.wasm"
) done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: json-as whole-document check' -- \
  "$runtime" corpora/json-as/run.mjs "$AS_SIMD_COMPARE_DIR/json-$engine-ungrouped.wasm" \
  "$AS_SIMD_COMPARE_DIR/json-$engine-grouped.wasm" build/twitter.min.json
```

## ASCII and flag scans

The pass also groups early-exit loops that use SIMD sign-bit masks or
test selected bits against zero. It ORs four loads, applies the mask once,
and tests the result. The original loop locates the exact hit. Signed
index loops enter the grouped path only with nonnegative bounds. The
correctness checks cover all four sign-bit widths, a runtime mask,
negative lengths, low bits that must be ignored, and memory traps.

These M4 Max rates count MiB/s of the scanned input. Parentheses give
the speedup over stock SIMD on matching 1 MiB spans.

| Runtime | UTF-8 ASCII | UTF-16 ASCII | Flagged records |
| --- | ---: | ---: | ---: |
| V8 | 88,577 (2.79×) | 95,273 (2.00×) | 92,856 (1.92×) |
| JavaScriptCore | 98,140 (3.40×) | 98,071 (1.91×) | 98,249 (1.87×) |
| Wago | 95,507 (4.09×) | 88,891 (3.04×) | 88,623 (2.93×) |

The 1 MiB automatic loops reached 0.98–1.01× handwritten throughput
on V8 and JavaScriptCore, and 1.88–2.05× on Wago. The 64-byte cases
reached 0.89–1.00× stock SIMD. The host was on AC power with active
virtualization and desktop processes. The tested utf-as transcoder at
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345` emitted byte-identical modules
with the pass enabled and disabled on all three profiles. Its ASCII and
multilingual outputs matched in both directions.
[Raw samples and module hashes](arm64-bit-test-samples.tar.gz).

```sh
npm run build:transform
sh corpora/compare-scan/build.sh bit-test
export AS_SIMD_COMPARE_DIR=build/compare-scan-bit-test AS_SIMD_COMPARE_HIT=high-bit
node corpora/compare-scan/check-constant.mjs "$AS_SIMD_COMPARE_DIR" bit-test
node corpora/compare-scan/check-bit-widths.mjs
export AS_SIMD_COMPARE_PROFILES='plain control hand auto auto-wago'
bun corpora/compare-scan/check-constant.mjs "$AS_SIMD_COMPARE_DIR" bit-test
node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.alloc(65536, Buffer.from([32, 0])))' "$AS_SIMD_COMPARE_DIR/ascii.bin"
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner="$AS_SIMD_COMPARE_DIR/wago-build"
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/compare-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped ASCII and flag scans' -- \
  sh corpora/compare-scan/measure.sh "$AS_SIMD_COMPARE_DIR/ascii.bin" "$AS_SIMD_COMPARE_DIR/results" "$runner/wago" "$rev"
```

## Compound JSON string events on ARM64

Set `AS_SIMD_ARM_EVENT_SCANS=1` to group the quote, backslash, and
control predicates in a bounded string scan. The two-vector UTF-16 loop
checks 64 bytes per iteration. A boolean SIMD reduction handles clean
groups and leaves the exact lane mask to the original loop on a hit.
The Wago schedule uses an end-relative cursor. Both `ptr + n <= end`
and `end - ptr >= n` bounds are accepted. The build checks partial
vectors, signed narrowing, and traps when a later vector in the same
iteration falls outside memory.

Rates are MiB/s of input for matching spans on M4 Max, with ratios
against stock SIMD in parentheses.

| Runtime | Span | Byte quotes and escapes | UTF-16 string events | Record events |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 55,406 (2.64×) | 56,060 (1.87×) | 37,844 (1.57×) |
| JavaScriptCore | 64 KiB | 54,441 (2.52×) | 54,682 (1.74×) | 37,788 (1.13×) |
| Wago | 64 KiB | 43,264 (2.42×) | 42,525 (1.80×) | 31,235 (1.74×) |
| V8 | 1 MiB | 53,376 (2.51×) | 54,723 (1.84×) | 36,959 (1.58×) |
| JavaScriptCore | 1 MiB | 55,594 (2.58×) | 56,658 (1.77×) | 39,045 (1.13×) |
| Wago | 1 MiB | 53,915 (2.85×) | 54,940 (1.76×) | 37,584 (1.90×) |

The 1 MiB UTF-16 scan reached 1.38× the handwritten rate on V8,
1.00× on JavaScriptCore, and 1.02× on Wago. The host ran on AC power
with background desktop and VM activity.

Six loops changed in the public json-as validator at
`4bbe5d86a339419289c652954e5c192b98e537f6`. The build agreed with
`JSON.parse` on 288 valid and malformed documents. Against the previous
transform, validation of a generated document with long ASCII strings
reached 1.02× on V8 and 1.23× on JavaScriptCore by paired medians. The
JavaScriptCore samples changed levels during the run. Validation of the
minified Twitter document reached 0.96× and 0.98× respectively, so the
schedule stays opt-in. The five default modules for the 24-program
cohort rebuilt byte for byte and passed their output checks.
[Raw samples and hashes](arm64-events-samples.tar.gz).

```sh
npm run build:transform
sh corpora/compare-scan/build.sh events
export AS_SIMD_COMPARE_DIR=build/compare-scan-events
node corpora/compare-scan/check-events.mjs
export AS_SIMD_COMPARE_PROFILES='plain control hand auto auto-wago'
bun corpora/compare-scan/check-events.mjs
node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.alloc(65536, Buffer.from([35, 0])))' "$AS_SIMD_COMPARE_DIR/clean.utf16le"
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner="$AS_SIMD_COMPARE_DIR/wago-build"
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/compare-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: compound event scans' -- \
  sh corpora/compare-scan/measure.sh "$AS_SIMD_COMPARE_DIR/clean.utf16le" "$AS_SIMD_COMPARE_DIR/results" "$runner/wago" "$rev"
```

For the whole-document check, follow the preceding json-as build
commands at the same upstream revision. Replace the variant loop with
the following, then use the same two-module timing command with
`long.json` or `build/twitter.min.json` as the input.

```sh
out="$AS_SIMD_COMPARE_DIR/json"
mkdir -p "$out"
engine=v8
for mode in 0 1; do
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_ARM_EVENT_SCANS="$mode" \
    node_modules/.bin/asc corpora/json-as/index.ts --config none --enable simd \
    --transform ../json-as/transform --transform ./transform --exportRuntime -O3 -o "$out/$engine-$mode.wasm"
done
node corpora/compare-scan/check-json-events.mjs "$out/$engine-0.wasm" "$out/$engine-1.wasm" "$out/long.json"
```

### Entering the grouped path after an exact probe

`AS_SIMD_ARM_EVENT_SCANS=probe` runs one original iteration before
checking bulk bounds. If the original guard ends the loop or the
predicate finds an event, the probe exits through the source path with
the exact saved mask. Clean iterations reach the same grouped loop as
`AS_SIMD_ARM_EVENT_SCANS=1`. The tests cover direct returns, loop exits,
the first group boundary, and traps in the original load order.

At 1 MiB the standalone UTF-16 probe reached 55,944 MiB/s on V8,
55,454 on JavaScriptCore, and 54,824 on Wago. These were 1.87×,
1.76×, and 1.75× stock SIMD respectively. The original grouped
schedule reached 54,539, 55,040, and 53,263 MiB/s in the same batch.
The 64-byte probe cases reached 0.97–1.01× stock SIMD across the
three runtimes and hit positions.

The table compares both opt-in schedules against the same transform
with grouping disabled for whole-document validation. Rates are input
MiB/s for the probe. Ratios use paired sample medians.

| Runtime | Input | Probe | Grouped ratio | Probe ratio |
| --- | --- | ---: | ---: | ---: |
| V8 | Long strings | 13,665 | 1.034× | 1.103× |
| JavaScriptCore | Long strings | 15,101 | 1.236× | 1.219× |
| Wago | Long strings | 12,770 | 1.189× | 1.165× |
| V8 | Twitter JSON | 3,811 | 0.969× | 0.971× |
| JavaScriptCore | Twitter JSON | 3,983 | 0.973× | 0.979× |
| Wago | Twitter JSON | 2,987 | 0.979× | 0.999× |

The probe recovers the Twitter validation throughput on Wago. V8
and JavaScriptCore still lose 2–3%, so both schedules remain opt-in.
The host ran on AC power with background VM activity. The JS captures
warm each pair for 12 rounds before recording samples.
[Raw samples, summaries, and hashes](arm64-event-probe-samples.tar.gz).

Build both schedules for the standalone comparison. For the
whole-document comparison, use the preceding json-as build loop with
`for mode in 0 1 probe` and build for `v8`, `jsc`, and `wago`. Generate
the long-string fixture with `check-json-events.mjs` as above.

```sh
npm run build:transform
sh corpora/compare-scan/build.sh events
sh corpora/compare-scan/build.sh events-probe
out=build/compare-scan-events-probe
node corpora/compare-scan/check-events.mjs "$out"
cp build/compare-scan-events/auto.wasm "$out/group.wasm"
cp build/compare-scan-events/auto-wago.wasm "$out/group-wago.wasm"
node -e 'require("node:fs").writeFileSync(process.argv[1], Buffer.alloc(65536, Buffer.from([35, 0])))' "$out/clean.utf16le"
mkdir -p "$out/payloads"
cp build/twitter.min.json "$out/payloads/twitter.min.json"
cp "$out/json/long.json" "$out/payloads/long.min.json"
for fixture in twitter long; do
  for mode in 0 1 probe; do cp "$out/json/wago-$mode.wasm" "$out/json/$fixture-$mode.wasm"; done
done
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
sh corpora/json-as/digit-runs/build-wago.sh "$out/scan-wago" corpora/compare-scan/wago.go "$rev"
sh corpora/json-as/digit-runs/build-wago.sh "$out/json-wago" corpora/json-as/window-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: early JSON event probe' -- \
  sh corpora/compare-scan/measure-event-probe.sh "$out" "$out/scan-wago/wago" "$out/json-wago/wago"
node corpora/compare-scan/report-event-probe.mjs "$out" "$out/results" "$rev"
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
