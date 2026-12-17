# Fusing text statistics scans

The JSON fixture counts escape bytes, whitespace and UTF-8 code-point
starts. The CSV fixture counts quotes, separator bytes and line-ending
bytes. Each statistic originally reads the full buffer in its own loop.

The transform matches adjacent counts with the same base and loop bound.
Each block now feeds every predicate from one SIMD load. The matcher
checks that each block's predicate depends only on that block and
constants. Nonzero initial counts, final cursors, the order of output
writes, and traps are preserved. The optimizer skips shared memory.
Bit masks based on arbitrary byte values use their original sign-bit
count unless the predicate is proven to generate entire byte masks.

- `AS_SIMD_SCAN_FUSION=1` shares the load and keeps scalar population
  counts for the masks.
- `AS_SIMD_SCAN_FUSION=batch` accumulates whole-byte predicates in SIMD
  lanes, then widens and sums after 128 blocks. The scalar counts handle
  the tail.
- `AS_SIMD_SCAN_FUSION=mixed` counts UTF-8 continuation patterns in two
  GP words while SIMD handles the remaining predicates.
- `AS_SIMD_SCAN_FUSION=batch-shared` also reuses a count when its set of
  byte values is a strict subset of another. In CSV, the separator
  accumulator only counts commas in the loop. The line-ending count is
  added when the batch is flushed.

The x64 and ARM64 speed profiles with an explicit V8, JavaScriptCore or
Wago hint select batching. JavaScriptCore also reuses subset counts.
Set `AS_SIMD_SCAN_FUSION=0` to isolate the rewrite. The 24 independent
programs in the original corpus compile to identical Wasm either way.

The handwritten runs test one-pass SIMD and a one-pass schedule with the
continuation count in GP words. The separate SIMD runs compile ordinary
AssemblyScript intrinsics without the transform. The build checks an
independent byte oracle, alternative seeds, live cursors, overlap, exact
memory ends, and out-of-bounds source reads.

## Throughput

Rates are MiB/s of input at 64 KiB, with plain SIMD → automatic in each
cell. The JSON fixture uses Twitter JSON and the CSV fixture uses the
quoted CSV projection.

| Host | Engine | JSON | CSV |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 4,844 → 17,177 | 5,356 → 22,255 |
| M4 Max | JavaScriptCore | 5,162 → 18,577 | 5,774 → 29,910 |
| M4 Max | Wago | 7,831 → 16,514 | 10,090 → 21,410 |
| Ryzen | V8 | 5,248 → 14,308 | 6,920 → 23,386 |
| Ryzen | JavaScriptCore | 8,504 → 12,753 | 8,914 → 33,120 |
| Ryzen | Wago | 4,766 → 13,357 | 7,045 → 17,460 |

On M4, the automatic 64 KiB JSON scan reached 1.84×, 1.32×, and 1.76×
the handwritten batched loop on V8, JavaScriptCore, and Wago. On CSV,
it reached 1.30×, 1.11×, and 1.19× respectively. The same JSON-only
comparison on Ryzen reached 2.74×, 1.45× and 1.27×. For Ryzen CSV the
automatic schedule reached 2.14×, 1.12× and 0.94× the handwritten batch
on V8, JavaScriptCore and Wago. The mixed GP/SIMD
scan improved M4 V8 JSON from 6,416 to 7,614 MiB/s over the fused
per-vector counts. The batched SIMD loop reached 17,177 MiB/s.
[Raw measurements](results).

## Reproduce

Use AssemblyScript 0.28.20 and the
[pinned Twitter JSON](../README.md#build-the-24-standalone-programs).
The CSV fixture projects the same tweet data into quoted CSV rows with
CRLF line endings. Build the [Wago stream runner](../stream-order#reproduce)
at revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set
`WAGO_STREAM_RUNNER` to its path.

```sh
npm run build:transform
arch=x64
sh corpora/text-statistics/build.sh "$arch-v8" "$arch-jsc" "$arch-wago"
node corpora/text-statistics/csv.mjs build/twitter.min.json build/text-statistics/tweets.csv

input=build/twitter.min.json
results=build/text-statistics/results/json
python3 ~/benchmark-lock.py --wait --owner 'as-simd: text statistics' -- \
  sh corpora/text-statistics/measure.sh "$arch" "$input" "$results" "${WAGO_STREAM_RUNNER:-}"
node corpora/text-statistics/report.mjs build/text-statistics "$input" "$results"
```

Use `arch=arm64` on Apple Silicon. For CSV, use
`build/text-statistics/tweets.csv` as the input and
`build/text-statistics/results/csv` as the results directory. The report
checks the input and Wasm hashes as well as the medians from both process
orders.

Pass `hand` as the fifth measurement argument for the batched handwritten
comparison, or `shared` for the nested byte-class sweep on JavaScriptCore.

## Batching short JSON and CSV inputs

The ARM64 V8 and JavaScriptCore profiles now batch from 256 bytes.
Each batch still handles at most 128 vectors, and the original scalar
count handles any tail smaller than four vectors. The experiment also
split the SIMD accumulators into two or four independent sets to test
whether a shorter dependency chain helps the longer scans.

At 1 KiB on M4 Max, the smaller batch reached these rates in MiB/s of
input. Arrows compare against the prior schedule in both module orders.

| Engine | Twitter JSON | CSV projection |
| --- | ---: | ---: |
| V8 | 6,090 → 16,062 (2.64×) | 6,693 → 21,357 (3.19×) |
| JavaScriptCore | 5,272 → 17,029 (3.23×) | 5,905 → 27,794 (4.71×) |
| Wago | 2,610 → 2,780 (1.07×) | 2,613 → 2,835 (1.09×) |

At 64 KiB and 1 MiB, the shorter batches changed JavaScript throughput
by at most 2.3% with one accumulator set. Two and four sets gave no
consistent gain across the sizes and inputs. Wago retains the original
batch. The AC-powered capture recorded background VM and compiler
activity. [JSON samples](results/banks-arm64/json),
[CSV samples](results/banks-arm64/csv).

Build with `AS_SIMD_TEXT_BANKS=1` and pass `banks` as the fifth argument
to the measurement script and the fourth argument to the reporter.
This build retains the earlier binaries as the benchmark controls and
checks that the ARM64 JavaScript defaults emit the measured short-batch
modules. For a direct transform comparison, `AS_SIMD_SCAN_SHORT_BATCH`
accepts `0` or `1`, and `AS_SIMD_SCAN_BANKS` accepts `1`, `2`, or `4`.

## Grouping independent mask sums

`AS_SIMD_SCAN_GROUP_SUM=2` or `4` adds the byte masks for two or four
successive vectors before updating each accumulator. The batch still
loads four vectors per iteration. With three statistics, the four-way
schedule replaces twelve loop-carried subtracts with nine independent
adds and three loop-carried subtracts. The bound on bytes per
accumulator and the per-vector tail are unchanged. The experiment
uses one accumulator bank and the existing direct classifiers,
including JavaScriptCore's shared CSV counts.

On M4 Max, the shorter dependency chain made little difference.
Across both workloads and all three engines, the 1 KiB, 64 KiB, and
1 MiB ratios rounded to 0.99–1.03× the current profile. The four-way
variant had the following input MiB/s at 1 MiB.

| Engine | Twitter JSON | CSV projection |
| --- | ---: | ---: |
| V8 | 15,773 (1.00×) | 21,934 (1.00×) |
| JavaScriptCore | 17,168 (0.99×) | 27,212 (1.00×) |
| Wago | 16,731 (1.00×) | 21,572 (0.99×) |

The two grouped schedules remain opt-in. The build verifies the
number of loads and accumulator updates, then checks the statistics,
live cursors, and memory-boundary behavior. The host ran on AC with
background VM activity. [Raw samples, summaries and host snapshot](results/groups/arm64.tar.gz).

```sh
npm run build:transform
export AS_SIMD_TEXT_MODULES=build/text-statistics-groups
AS_SIMD_TEXT_GROUP_SUMS=1 sh corpora/text-statistics/build.sh arm64-v8 arm64-jsc arm64-wago
node corpora/text-statistics/csv.mjs build/twitter.min.json "$AS_SIMD_TEXT_MODULES/tweets.csv"
sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_TEXT_MODULES/runner-build"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: grouped text mask counts' -- sh -eu -c '
  root=$AS_SIMD_TEXT_MODULES
  runner="$root/runner-build/wago"
  sh corpora/text-statistics/measure.sh arm64 build/twitter.min.json "$root/results/json" "$runner" groups
  sh corpora/text-statistics/measure.sh arm64 "$root/tweets.csv" "$root/results/csv" "$runner" groups
'
node corpora/text-statistics/report.mjs "$AS_SIMD_TEXT_MODULES" build/twitter.min.json \
  "$AS_SIMD_TEXT_MODULES/results/json" groups
node corpora/text-statistics/report.mjs "$AS_SIMD_TEXT_MODULES" "$AS_SIMD_TEXT_MODULES/tweets.csv" \
  "$AS_SIMD_TEXT_MODULES/results/csv" groups
```

## Sharing a lookup across the JSON byte classes

`AS_SIMD_SCAN_FUSION=batch-table` builds two nibble tables for the JSON
escape, whitespace, and continuation predicates. The table assigns one
bit to each distinct row of permitted low nibbles within a class. A
single pair of shuffles classifies the input for all three accumulators.
The `batch-table-mixed` variant counts continuation bits in GP registers
while SIMD handles the remaining two counts. The CSV fixture keeps its
existing batch because its predicates are cheaper to evaluate directly.

At 1 MiB on M4 Max, JSON throughput was as follows in MiB/s. Each JavaScript
candidate used its own paired control. Wago measured all variants in one
rotating comparison.

| Engine | Current → table | Current → mixed table |
| --- | ---: | ---: |
| V8 | 16,890 → 11,333 | 17,146 → 9,630 |
| JavaScriptCore | 18,506 → 14,175 | 17,828 → 10,982 |
| Wago | 17,664 → 11,331 | 17,664 → 9,614 |

The current batched accumulators stay the default. The shared lookup
reduced separate classification work, and its dependent shuffles and
mask extraction still cost more on these profiles. Both architectures
passed checks over all byte values, batch tails, overlap, and traps.
The M4 was on AC power with background activity recorded in the samples.
[Raw samples](results/table-arm64).

```sh
arch=arm64
out=build/text-statistics/results/table-$arch
AS_SIMD_TEXT_TABLE=1 sh corpora/text-statistics/build.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: shared text-classification tables' -- \
  env AS_SIMD_TEXT_BYTES='65536 1048576' sh corpora/text-statistics/measure.sh \
  "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" table
node corpora/text-statistics/report.mjs build/text-statistics build/twitter.min.json "$out" table
```

## Mixed GP and SIMD byte counts

`AS_SIMD_SCAN_FUSION=batch-gp` moves one two-bit-prefix count to the
integer ALU. The batch still loads each vector once and updates the
other counters with SIMD. GP accumulation uses one byte counter per
lane and one word per vector half. A batch contains at most 128
vectors, so the byte counters cannot carry. The final sum widens the
two words before combining them.

On the JSON fixture this counts UTF-8 continuation bytes in GP
registers, leaving JSON escapes and whitespace on SIMD. The CSV
fixture has no prefix count and exercises the existing SIMD schedule.
The build checks all four two-bit prefixes, all byte values,
fully matching batches, and boundary and overlap behavior.

On M4 Max, the summary of the Twitter JSON bytes reached these rates
against the previous as-simd schedule. The quoted ranges cover
64 KiB and 1 MiB inputs.

| Runtime | Mixed input MiB/s | Versus previous as-simd |
| --- | ---: | ---: |
| V8 | 19,996–20,124 | 1.16× |
| JavaScriptCore | 19,979–20,151 | 1.08× |
| Wago | 15,921–16,957 | 0.93–0.94× |

The same summary over extracted tweet CSV bytes reached 1.16× on V8,
1.07× on JavaScriptCore, and 0.93× on Wago. The CSV-specific summary
was within 1% in both runs. These are byte-statistics kernels. The
complete json-as parser was outside this capture.
[Raw samples and module hashes](results/gp-arm64.tar.gz).

The ARM64 V8 and JavaScriptCore defaults select the mixed schedule for
groups of three byte-count scans that include a continuation count.
Both profiles reproduced the measured Wasm byte for byte. The Wago
and AMD64 profiles retain their existing SIMD schedule.

```sh
export AS_SIMD_TEXT_MODULES=build/text-statistics-gp
export AS_SIMD_TEXT_GP_BATCH=1 AS_SIMD_TEXT_BYTES='65536 1048576'
atock -t build -- sh corpora/text-statistics/build.sh arm64-v8 arm64-jsc arm64-wago
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_TEXT_MODULES/runner-build"
out="$AS_SIMD_TEXT_MODULES/results/json"
runner="$AS_SIMD_TEXT_MODULES/runner-build/wago"
atock -t bench -d 'as-simd: mixed text counts' -- \
  sh corpora/text-statistics/measure.sh arm64 build/twitter.min.json "$out" "$runner" gp
node corpora/text-statistics/report.mjs "$AS_SIMD_TEXT_MODULES" build/twitter.min.json "$out" gp
```

## SIMD-free scans

The packed-word pass recognizes adjacent read-only reductions after
as-simd has lowered their AssemblyScript SIMD predicates to integer
operations. A fused iteration shares two 64-bit loads across all the
counts. The matcher requires the same source and block count, checks that
scratch reads have a preceding write inside the predicate, and keeps the
final induction values. There are no writes to reorder inside the fused
loops.

- `AS_SIMD_WORD_SCAN_FUSION=1` shares the two word loads.
- `AS_SIMD_WORD_SCAN_FUSION=pack` also combines each pair of populations
  when both inputs contain only one bit per byte. The second mask shifts
  one bit so the two masks are disjoint.
- `AS_SIMD_WORD_SCAN_FUSION=batch` accumulates the flags in packed byte
  lanes and reduces after 64 iterations. The sum fits without cross-byte
  carries even for an all-matching block.
- `pack-shared` and `batch-shared` also reuse the count of a strict subset
  of the byte class. The transform evaluates all 256 byte values only
  after proving that the scalar operations cannot carry or borrow across
  bytes. For CSV separators, this replaces the three-byte class with a
  comma test and reuses the line-ending count.

The ARM64 profiles and Ryzen V8 select packed population counts. Ryzen
JavaScriptCore and Wago select byte accumulators. When a subset can be
reused, JavaScriptCore on both architectures and V8 use packed population
counts with the shared byte class. Set
`AS_SIMD_WORD_SCAN_FUSION=0` to measure the existing separate packed
scans.

At 64 KiB, these rates compare the separate SWAR lowering with the first
fused SWAR schedule, in MiB/s.

| Host | Runtime | JSON | CSV |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 3,779 → 4,283 | 4,213 → 5,964 |
| M4 Max | JavaScriptCore | 3,900 → 4,683 | 4,540 → 7,002 |
| M4 Max | Wago | 2,905 → 3,287 | 2,987 → 4,607 |
| Ryzen | V8 | 2,012 → 2,281 | 2,526 → 3,537 |
| Ryzen | JavaScriptCore | 2,152 → 2,285 | 2,662 → 3,766 |
| Ryzen | Wago | 1,722 → 1,964 | 2,198 → 3,270 |

At 64 KiB against the handwritten SWAR loop, automatic JSON reached
0.98–1.31× across the six host and runtime combinations. Automatic CSV
reached 0.90–1.08×. The handwritten CSV schedule shares the line-ending
count across statistics. At that stage the automatic SIMD-free schedule
shared loads and packed counts independently for each statistic.

### Shared byte classes

The subset rule brings automatic CSV within 6% of the handwritten SWAR
loop on both hosts in V8 and JavaScriptCore. Rates are MiB/s at 64 KiB.
Each shared-class run has its own paired handwritten comparison.

| Host | Runtime | Previous schedule | Shared byte classes | Relative to handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 5,968 | 6,338 | 0.97× |
| M4 Max | JavaScriptCore | 6,980 | 7,112 | 1.00× |
| Ryzen | V8 | 3,564 | 3,743 | 0.98× |
| Ryzen | JavaScriptCore | 3,795 | 3,915 | 0.95× |

Wago keeps the previous schedule at 4,677 MiB/s on M4 and 3,222 MiB/s
on Ryzen. The variants with shared classes reached 4,478–4,554 MiB/s on
M4 and 3,174–3,196 MiB/s on Ryzen.
[Paired measurements](word-results/shared).

The SIMD-free build checks that each transformed function's fused loop
has exactly two 64-bit loads and matches the same scalar oracle as the
native fixtures. The handwritten word loop counts comma and line-ending
bytes separately, then adds them to obtain the separator count.

```sh
arch=x64
sh corpora/text-statistics/build-words.sh "$arch-v8" "$arch-jsc" "$arch-wago"
input=build/twitter.min.json
results=build/text-words/results/json
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed text scans' -- \
  sh corpora/text-statistics/measure.sh "$arch" "$input" "$results" "${WAGO_STREAM_RUNNER:-}" words
node corpora/text-statistics/report.mjs build/text-words "$input" "$results" words
```

Use `word-hand` in place of `words` for the handwritten comparison.
Use `word-shared` to compare the shared-class variants against the same
handwritten loop and the earlier automatic schedules.
[Packed-word measurements](word-results).
