# Counting byte classes in packed words

The SIMD-free compiler recognizes a population count over Boolean
combinations of byte masks. It evaluates the predicate over the 256
possible bytes, combines compatible ranges, and emits a test for eight
bytes at a time in each of two `u64` words. The result keeps one bit per
byte until the population count. When a constant vector load is used only
by the expression, the private-memory loop reads its two words directly.
The generic lowering still handles expressions with independent input
vectors, visible side effects or a narrowed intermediate mask.

The optimization is enabled for SIMD-free `-O3` builds at shrink level
zero. Set `AS_SIMD_WORD_BYTE_COUNTS=0` for the old lowering, `1` to keep
the materialized vector, or `pack` to combine the two word masks before
one population count. The archived build disables the later
[captured-load](../byte-permutations) and
[packed lane arithmetic](../word-lane-algebra) optimizations for the
24-program comparison.

## Complete 24-program comparison

These are geometric means at 1 MiB. The best previous SWAR build enables
the existing local sparse-count pass. The 11 scanners account for the
changes. All 24 programs are included in the full cohort column.

| Host and engine | Scanners vs prior SWAR | Full cohort vs prior SWAR | Scanners vs plain SIMD | Full cohort vs plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | 3.14× | 1.69× | 0.52× | 0.35× |
| Ryzen JavaScriptCore | 3.92× | 1.87× | 0.51× | 0.39× |
| Ryzen Wago | 3.96× | 1.93× | 0.43× | 0.35× |
| M4 V8 | 3.70× | 1.83× | 1.38× | 0.55× |
| M4 JavaScriptCore | 4.06× | 1.90× | 1.79× | 0.60× |
| M4 Wago | 4.71× | 2.03× | 1.03× | 0.61× |

The scanner rates range from 0.21× to 0.77× the handwritten SIMD
geometric means at 1 MiB depending on the host and engine. The scalar
compiler avoids intermediate vector materialization in the measured
byte loops. On the combined Ryzen Wasm module, this reduced the binary
from 24,316 to 11,634 bytes.
[Ryzen V8](../results/x64-swar-byte-counts-node-prior-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-swar-byte-counts-bun-prior-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-swar-byte-counts-wago-forward-1048576.jsonl),
[M4 V8](../results/arm64-swar-byte-counts-node-prior-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-swar-byte-counts-bun-prior-forward-1048576.jsonl),
[M4 Wago](../results/arm64-swar-byte-counts-wago-forward-1048576.jsonl).

The single-popcount experiment combines the high word's flags with the
low word's flags in adjacent bit positions. At 1 MiB it changed scanner
throughput by −1.5% to +0.2% across the Ryzen engines. On M4 it gained
4.1% in JavaScriptCore and 2.7% in Wago, while V8 hex counting lost 17%.
The default keeps the two counts. [Ryzen packed Wago](../results/x64-swar-byte-counts-packed-wago-forward-1048576.jsonl),
[M4 packed V8](../results/arm64-swar-byte-counts-packed-node-value-forward-1048576.jsonl),
[M4 packed JavaScriptCore](../results/arm64-swar-byte-counts-packed-bun-value-forward-1048576.jsonl).

## Reproduce

Use AssemblyScript 0.28.20 and the
[pinned Twitter payload](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) at commit
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. The build checks every byte
in every lane against a scalar oracle, boundary traps, complemented
masks, a narrowed mask, the generic vector API, and retained load order.

```sh
npm run build:transform
arch=x64
out=build/swar-byte-counts/results
sh corpora/swar-byte-counts/build.sh "$arch"
atock -t bench -d 'as-simd: packed byte classifiers' -e 10m -- \
  sh corpora/swar-byte-counts/measure.sh "$arch" build/twitter.min.json "$out" \
    "$WAGO_STREAM_RUNNER" 1024 65536 1048576
node corpora/swar-byte-counts/report.mjs build/twitter.min.json "$out"
```

For Apple Silicon use `arch=arm64`. Pass `packed` as the second build
argument and set `AS_SIMD_BYTE_COUNTS_SUITE=swar-byte-counts-packed`
for the measurement. In that comparison, `value` is the direct-load
control with two population counts.

## Factored sign tests

`AS_SIMD_WORD_BYTE_COUNTS=factored` groups packed predicates that
share the same byte sign bit. Each group computes its low-seven-bit
matches before applying the sign condition once. Bits below bit seven
are cleared once before each population count. A range beginning at
zero or ending at the largest masked value uses a single bound.

Compared with the direct-load lowering, the ARM64 build emits 2–12
fewer `i64.and`, `i64.or`, `i64.xor`, `i64.add`, and `i64.sub`
instructions per scanner across all eleven classifiers. The build
also checks a predicate that combines sign-independent matches with
different ranges on either side of the sign boundary.

```sh
npm run build:transform
arch=arm64
out=build/swar-byte-counts-factored/results
sh corpora/swar-byte-counts/build.sh "$arch" factored
AS_SIMD_BYTE_COUNTS_SUITE=swar-byte-counts-factored \
  atock -t bench -d 'as-simd: factored packed byte classifiers' -e 10m -- \
  sh corpora/swar-byte-counts/measure.sh "$arch" build/twitter.min.json "$out" \
    "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/swar-byte-counts/report.mjs build/twitter.min.json "$out"
```

The factored suite compares `value` (the direct-load control) with
`auto` (the factored lowering). JavaScript benchmarks this pair.
Wago includes the other four reference profiles in its rotating batch.

The ARM64 V8, JavaScriptCore, and Wago speed profiles use the factored
lowering. The original production comparison keeps the other optimizer
passes enabled and fixes the reduction schedule to ordinary popcount
to isolate the factoring change. Only the eleven classifier function
bodies changed. A separate
JSON and CSV statistics fixture retains one fused loop and two input
loads for three counters.

Rates are geometric means across the eleven classifiers at 1 MiB.
Each rate counts MiB/s of input. The speedups use both module orders.

| Runtime | Direct SWAR | Factored SWAR | Speedup |
| --- | ---: | ---: | ---: |
| V8 | 9,637 | 11,044 | 1.14× |
| JavaScriptCore | 11,110 | 13,092 | 1.18× |
| Wago | 7,350 | 8,899 | 1.21× |

At 64 KiB these means gained 14%, 16%, and 19%, respectively. The
full 24-program geometric means gained 6–9% at 1 MiB. On Wago, CSV
specials and JSON whitespace each gained about 37% at 1 MiB. Both
captures ran on AC with a background VM and Spotlight activity. The
earlier isolated screen gained 14–17% at 1 MiB. [Production samples
and host snapshot](factored-production-arm64.tar.gz).
[Isolated screen and host snapshot](factored-screen-arm64.tar.gz).

For the exact production comparison, build with
`sh corpora/swar-byte-counts/build.sh "$arch" factored-production`.
Set `out=build/swar-byte-counts-factored-production/results` and
`AS_SIMD_BYTE_COUNTS_SUITE=swar-byte-counts-factored-production`
for the same measurement command.
Extract either sample archive and pass its `results` directory to
`report.mjs` after rebuilding the corresponding Wasm modules.

### Packed interval tests

A byte interval has two ordered boundaries. In the XOR schedule,
two independent additions set bit seven at those boundaries. XOR
keeps the bytes between them. In the modular schedule, a carry-free
addition and a seven-bit mask move the lower bound to zero. One
upper-bound test then selects the interval. Both reuse the existing
sign test and the batched population count. The ARM64 V8 and
JavaScriptCore speed profiles select XOR. ARM64 Wago selects modular
subtraction. The explicit `factored` setting selects the earlier
arithmetic.

The table gives the paired comparison over 1 MiB inputs. Throughput
is MiB/s in the pair with the previous SWAR transform. The SIMD
columns give speedups measured in their respective direct pairs.

| Runtime | Classifier | Previous SWAR | Selected SWAR | vs plain SIMD | vs handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Hex digits | 13,003 | 14,689 | 3.13× | 1.23× |
| V8 | Base64 alphabet | 10,651 | 11,720 | 3.31× | 0.89× |
| V8 | URI unreserved | 7,814 | 8,329 | 2.95× | 0.65× |
| V8 | JSON whitespace | 13,040 | 13,683 | 2.07× | 0.82× |
| JavaScriptCore | Hex digits | 13,818 | 15,333 | 3.86× | 1.15× |
| JavaScriptCore | Base64 alphabet | 11,290 | 12,594 | 4.09× | 0.98× |
| JavaScriptCore | URI unreserved | 8,128 | 8,774 | 3.41× | 0.67× |
| JavaScriptCore | JSON whitespace | 13,286 | 14,091 | 2.41× | 0.86× |
| Wago | Hex digits | 7,793 | 9,563 | 2.00× | 0.42× |
| Wago | Base64 alphabet | 5,845 | 6,324 | 1.78× | 0.31× |
| Wago | URI unreserved | 4,814 | 5,043 | 1.77× | 0.24× |
| Wago | JSON whitespace | 9,867 | 10,559 | 1.47× | 0.29× |

The four changed classifiers gained 8.8%, 8.9%, and 10.5% in geometric
mean on V8, JavaScriptCore, and Wago. Across all 24 programs the
respective gains were 1.5%, 0.6%, and 1.9%. The machine ran on AC
with background VM activity. The corrected build checks that the
intended classifiers actually use different packed arithmetic,
and the shipped defaults match the timed modules byte for byte.
The conformance checks cover every byte in every lane, page edges,
batched counts, and a masked interval formed from disjoint ranges.
[Both schedules, host snapshots, and verified reports](interval-results).

```sh
npm run build:transform
runner=build/swar-byte-counts-interval-wago/wago
sh corpora/json-as/digit-runs/build-wago.sh "$(dirname "$runner")"
for mode in xor wrap; do
  sh corpora/swar-byte-counts/build.sh arm64 "interval-$mode"
done
atock -t bench -d 'as-simd: packed intervals' -e 4m -- sh -ec '
  for mode in xor wrap; do
    export AS_SIMD_BYTE_COUNTS_SUITE="swar-byte-counts-interval-$mode"
    sh corpora/swar-byte-counts/measure.sh arm64 build/twitter.min.json "build/$AS_SIMD_BYTE_COUNTS_SUITE/results" "$1" 65536 1048576
  done
' sh "$runner"
for mode in xor wrap; do
  node corpora/swar-byte-counts/report.mjs build/twitter.min.json "build/swar-byte-counts-interval-$mode/results"
done
```
For sample replay, extract `interval-results/samples.tar.gz` and pass
its `xor` or `wrap` directory to `report.mjs` after building that profile.

## Reducing byte flags with GP multiplication

`AS_SIMD_WORD_BYTE_REDUCTION=multiply` recognizes two populations
over packed high-byte flags, including the merged form emitted by the
scan fuser. It shifts each mask into byte counts of zero or one, adds
the words, and multiplies by repeated byte ones to sum the eight
columns. Every column is at most two and the final count is at most
sixteen, so neither operation carries across the byte fields.

At 1 MiB, the geometric means below compare the default popcount
reduction with GP multiplication. Rates are MiB/s of input.

| Runtime | Eleven scanners, popcount → multiply | Fused JSON and CSV, popcount → multiply |
| --- | ---: | ---: |
| V8 | 11,170 → 10,380 (0.93×) | 6,064 → 5,635 (0.93×) |
| JavaScriptCore | 13,037 → 12,687 (0.97×) | 7,134 → 6,274 (0.88×) |
| Wago | 9,185 → 8,868 (0.97×) | 4,625 → 4,055 (0.88×) |

The ARM64 profiles keep popcount. The multiply rule ran after scan
fusion, so both fused statistics kernels retained two input loads per
iteration. The host was on AC power with an active VM and background
media indexing. [Raw samples and host snapshot](byte-reduction-arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
sh corpora/swar-byte-counts/reduction.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh build/byte-reduction/wago-build
runner=build/byte-reduction/wago-build/wago
input=build/twitter.min.json
sh corpora/swar-byte-counts/reduction.sh "$arch" check-wago "$input" "$runner"
atock -t bench -d 'as-simd: packed byte popcount versus GP multiply' -e 10m -- \
  sh corpora/swar-byte-counts/reduction.sh "$arch" measure "$input" "$runner"
node corpora/swar-byte-counts/report-reduction.mjs "$arch" "$input"
```

## Batching standalone byte counts

The standalone loop optimizer collects 64 blocks of byte flags in two
packed counters. It accumulates the two input words independently and
does one horizontal sum per batch. The loop reads the same two words
per block, in the original order. The ordinary loop handles up to 63
remaining blocks and preserves the final postdecrement of the loop count.

`AS_SIMD_WORD_BYTE_REDUCTION=batch` processes one block per inner
iteration. `batch4` processes four. At 1 MiB, the eleven scanner
geometric means were:

| Runtime | Ordinary → one block, MiB/s | Ordinary → four blocks, MiB/s |
| --- | ---: | ---: |
| V8 | 10,932 → 10,978 (1.00×) | 10,966 → 13,892 (1.27×) |
| JavaScriptCore | 12,701 → 13,201 (1.04×) | 12,906 → 14,215 (1.10×) |
| Wago | 9,188 → 9,626 (1.05×) | 9,188 → 9,137 (0.99×) |

V8 selects four blocks, raising the full 24-program geometric mean
by 11% at 1 MiB. JavaScriptCore uses one block for larger predicates.
Its URI classifier gains 1% with one block and loses 8% with four.
Wago selects four blocks for small predicates. Its UTF-8 code point
counter reaches 26,786 MiB/s from 16,294 MiB/s, or 1.64×. The default
V8 module matches the timed four-block module byte for byte. The
JavaScriptCore and Wago default function bodies match their selected
candidates. The V8 four-block module grew from 9,966 to 23,340 bytes.
The Mac ran on AC with an active VM and concurrent Node activity.
[Samples and host snapshot](byte-batches-arm64.tar.gz).

Run the same commands as for GP multiplication with
`AS_SIMD_BYTE_REDUCTION_EXPERIMENT=batches` exported. The build
compiles the one-block and four-block candidates, compares their
outputs on either side of batch boundaries, and validates the Wasm
with SIMD disabled. The report defaults to
`build/byte-batches/arm64/results` for ARM64.

### Sharing the full-batch and remainder body

`compact`, `compact2`, and `compact4` process a short final batch
with the same predicate code and horizontal reduction as a full
batch. The two- and four-block bodies execute a single block whenever
fewer than their usual group size remain. The final postdecrement
still executes after the last load.

Against the forced four-block schedule at 1 MiB, the eleven scanner
geometric means changed as follows. The last column gives the V8
application Wasm size.

| Shared-body width | V8 | JavaScriptCore | Wago | V8 Wasm size |
| --- | ---: | ---: | ---: | ---: |
| 1 | 0.79× | 0.95× | 1.07× | 11,005 B |
| 2 | 0.79× | 0.95× | 1.06× | 14,372 B |
| 4 | 0.93× | 0.99× | 1.08× | 20,392 B |

The forced four-block V8 module is 23,340 bytes. V8 and JavaScriptCore
retain their previous speed schedules. Wago now selects compact
four-block batches for medium predicates and one block for the largest
predicates. Its simple sign classifiers retain the earlier four-block
loop. Against Wago's prior default, the selected function bodies
improved the eleven-scanner geometric mean from 9,595 to 10,118 MiB/s
at 1 MiB. The JSON escape counter went from 10,642 to 12,327 MiB/s.
These rates use the paired candidate samples for each selected
function. The combined default was checked for identical function
bodies and exact output. Its Wasm grew from 10,525 to 19,080 bytes.

Both captures ran on AC. Compilation and a VM were active during the
three-runtime sweep. The Wago default comparison recorded a VM and
editor activity. [Three-runtime samples](byte-batches-compact-arm64.tar.gz).
[Wago default comparison](byte-batches-compact-wago-arm64.tar.gz).

To reproduce, export `AS_SIMD_BYTE_REDUCTION_EXPERIMENT=compact`
for the three-runtime sweep or `compact-wago` for the Wago default
comparison, then run the build, check, measurement, and report
commands above. Extract either archive and pass its `results`
directory as the third argument to `report-reduction.mjs`.

### Cursor-based batch backedges

`AS_SIMD_WORD_BYTE_REDUCTION=cursor4` derives the inner backedge from
the input pointer and an end address. The block count changes once per
64-block batch. `cursor-compact4` also shares the batch body with the
remainder, using the unsigned distance to the end address to decide
whether four blocks fit. The address arithmetic retains the original
32-bit wrapping behavior. Both schedules preserve the final
postdecrement, and the live-state fixture verifies the final pointer
and count across full and partial batches.

These are paired throughput ratios against each runtime's existing
ARM64 SWAR profile at 1 MiB. The scanner columns cover all 11 byte
classifiers. The cohort columns cover all 24 programs.

| Runtime | Cursor, scanners | Compact cursor, scanners | Cursor, cohort | Compact cursor, cohort |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.002× | 0.928× | 0.996× | 0.964× |
| JavaScriptCore | 1.009× | 0.972× | 1.004× | 0.981× |
| Wago | 0.933× | 0.988× | 0.969× | 0.994× |

The compact variant reduced the V8 module from 22,460 to 19,631 bytes,
with a 7.2% loss across the scanners. On Wago, forcing a noncompact
four-block group dropped JSON escape counting to 0.67× the current
schedule. Both candidates remain opt-in. The benchmark ran on AC
with a background VM and indexing activity. The Wasm validator, the
per-byte oracle, the batch-boundary checks, and the Wago output
comparison passed. [Raw samples and reports](cursor-results).

```sh
npm run build:transform
export AS_SIMD_BYTE_REDUCTION_EXPERIMENT=cursor
runner=build/byte-batches-cursor/wago-build/wago
sh corpora/json-as/digit-runs/build-wago.sh "$(dirname "$runner")"
sh corpora/swar-byte-counts/reduction.sh arm64 build
sh corpora/swar-byte-counts/reduction.sh arm64 check-wago build/twitter.min.json "$runner"
atock -t bench -d 'as-simd: cursor-based byte batches' -e 3m -- \
  sh corpora/swar-byte-counts/reduction.sh arm64 measure build/twitter.min.json "$runner"
node corpora/swar-byte-counts/report-reduction.mjs arm64 build/twitter.min.json
```

For sample replay, extract `cursor-results/samples.tar.gz` and pass the
extracted directory to the reporter after building the modules.

### Independent accumulator pairs

`AS_SIMD_WORD_BYTE_BANKS=2` or `4` alternates input blocks between
two or four independent pairs of packed counters in a four-block
loop. The predicates, loads, and batch length stay the same.
Each byte position receives at most 128 hits in a batch, so adding
the pairs before the horizontal sum is carry-free. One- and
two-block loops keep their original accumulators.

Paired throughput at 1 MiB relative to each ARM64 runtime's default.

| Runtime | Two pairs, 11 scanners | Four pairs, 11 scanners | Two pairs, all 24 | Four pairs, all 24 |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.999× | 0.951× | 1.003× | 0.979× |
| JavaScriptCore | 1.005× | 0.981× | 1.001× | 0.991× |
| Wago | 0.989× | 0.895× | 0.995× | 0.949× |

The two-pair results sit within 1.1% of the controls across the
scanners at 1 MiB. Four pairs lost 2–11% across the scanners and
increased the V8 module from 22,460 to 23,219 bytes. The host was on
AC with substantial VM, Docker, and Spotlight activity. Small
differences in this capture do not establish a speedup. Both
schedules remain opt-in. The original, two-pair and four-pair
binaries passed the byte oracle, full and short batch checks,
the SIMD-free Wasm validator, and Wago output comparisons.
[Samples, host snapshot, and reports](banks-results).

```sh
npm run build:transform
export AS_SIMD_BYTE_REDUCTION_EXPERIMENT=banks
runner=build/byte-batches-banks/wago-build/wago
sh corpora/json-as/digit-runs/build-wago.sh "$(dirname "$runner")"
sh corpora/swar-byte-counts/reduction.sh arm64 build
sh corpora/swar-byte-counts/reduction.sh arm64 check-wago build/twitter.min.json "$runner"
atock -t bench -d 'as-simd: interleaved byte accumulators' -e 3m -- \
  sh corpora/swar-byte-counts/reduction.sh arm64 measure build/twitter.min.json "$runner"
node corpora/swar-byte-counts/report-reduction.mjs arm64 build/twitter.min.json
```
## Density-selected packed classifiers

For a sparse byte class, the transform can derive a conservative
filter from the bits shared by every member. A packed subtract checks
whether any byte in a word can match the filter. A negative result skips
all exact comparisons. A positive result still runs the original packed
predicate, so a borrow into the next byte or a coarse match outside the
class cannot affect the count.

The fixed `block` mode checks two words together. The fixed `word` mode
can skip either word independently. The adaptive schedules recognize
private counted scans, check the full readable span, and sample eight
blocks of each chunk of up to 16 KiB before selecting the gated or
ordinary packed loop. Shared memory and spans that may trap use the
ordinary path. The tests compare all 24 outputs, count every byte in
each lane, and verify live counters and pointers across chunk boundaries.

Ryzen 5950X results below use aligned 1 MiB buffers. Rates are MiB/s of
input. The DNA-letter counter reads the pinned Twitter JSON fixture,
where matching bytes are sparse. The plain SIMD ratio comes from a
separate two-order pair using the same input and modules.

| Engine | Previous SWAR → adaptive SWAR | Speedup | Against plain SIMD |
| --- | ---: | ---: | ---: |
| V8 | 4,670 → 9,891 | 2.11× | 0.94× |
| JavaScriptCore | 5,595 → 8,475 | 1.51× | 0.78× |
| Wago | 3,698 → 5,761 | 1.56× | 0.65× |

Across all 24 programs and both alignments, geometric means improved
1.6–3.5% on the JSON input and 9.9–14.2% on a repeating sequence of
every byte value. The dense fixture stayed within about 2% overall. V8
CSV classification lost up to about 4%. The selected
modules grew by about 6 KiB because four counters contain both loops.
The AMD64 SIMD-free speed profiles now use adaptive word gates on V8
and Wago and adaptive block gates on JavaScriptCore. Use
`AS_SIMD_WORD_BYTE_GATE=0` for the previous lowering.

The [selective AMD64 default](selective-gate.md) now applies the adaptive
gate only to byte sets with at most four varying bit positions. Its pinned
V8, JavaScriptCore, and Wago receipts include sparse and dense inputs.

The [capture](packed-byte-gates-x64.tar.gz) contains both sweeps, source
revisions, exact Wasm, and verified reports. It includes fixed gates,
dense and sparse inputs, and comparisons with stock and handwritten
SIMD. The reporter calls the previous SWAR module `wago` because it
uses the existing Wago cohort runner. The prior SWAR module was
compiled for each respective engine.

```sh
export AS_SIMD_BYTE_GATE_ADAPTIVE=1
input=../json-as/assembly/__benches__/payloads/twitter.min.json
atock -t test -- sh -ec 'npm run build:transform; sh corpora/swar-byte-counts/gates.sh build "$1"' sh "$input"
atock -t build -- sh corpora/swar-byte-counts/gates.sh runner
atock -t bench -d 'as-simd: packed byte gates' -- taskset -c 2 sh corpora/swar-byte-counts/gates.sh measure
sh corpora/swar-byte-counts/gates.sh report
```

For archived replay, extract the capture, copy the pinned Twitter input
to `inputs/twitter.bin`, and set `AS_SIMD_BYTE_GATE_DIR` to its `adaptive`
or `fixed` directory. Set `AS_SIMD_BYTE_GATE_ADAPTIVE=0` for `fixed`.

## Translated punctuation sets

`AS_SIMD_WORD_ROTATED_BYTE_COUNTS=1` lowers some byte classifiers to
one wrapping translation and a masked equality per packed word. It
keeps up to two other members as equality checks. For JSON structural
bytes, subtracting 91 maps `[`, `]`, `{`, and `}` to 0, 2, 32,
and 34. Clearing the two changing bits tests all four brackets at
once. Comma and colon keep their own checks. The packed addition uses
seven bits per lane and restores the sign bit without carrying into
the adjacent byte.

The build compares ordinary SIMD, handwritten SIMD, and matched SWAR
profiles, checks every possible input byte in each lane, and checks
short-load traps and the full 24-program application corpus.
For `jsonStructural`, the AMD64 build emits 41 packed-word load,
arithmetic, and popcount instructions in the function body, down
from 55 in the matched SWAR build. The count includes both halves
of each vector.

```sh
arch=x64
out=build/rotated-byte-counts/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- env "PATH=$PATH" GOPATH="$(go env GOPATH)" GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/sparse-classes/build.sh words "$1"
  cp ../json-as/assembly/__benches__/payloads/twitter.min.json "$2/input.bin"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner" corpora/stream-order/wago.go "$3"
' sh "$arch" "$out" "$revision"
atock -t bench -d 'as-simd: rotated word byte classes' -e 3m -- \
  sh corpora/measure-paired-streams.sh "$out" rotated-byte-counts "$revision" auto
node --input-type=module - "$out" <<'JS'
import { reportStreams } from "./corpora/report-paired-streams.mjs";
const build = process.argv[2];
reportStreams(build + "/results", {
  build, profiles: ["plain", "control", "hand", "auto"],
  baselines: ["plain", "control", "hand"], candidates: ["auto"],
  kernels: ["jsonStructural", "sourceBrackets", "operatorBytes"],
});
JS
```
