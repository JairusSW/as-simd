# Current 24-program comparison

This sweep builds the full 24-program application corpus from one revision
of the transform, with both default and engine-tuned captures. All
profiles use the same AssemblyScript version, `-O3`, and input spans.
The build compares exported results and output memory.

The sweep measures 64 KiB and 1 MiB buffers on V8, JavaScriptCore, and Wago.
Each pair runs in both module orders. The report verifies the input bytes,
module hashes, sample medians, and all 24 kernel names before calculating
MiB/s, ratios, and counts meeting the 1.3× and 1.5× goals. JavaScript rates
against plain SIMD and handwritten SIMD come from separate pairs.

## Cheap single-predicate scanner batching on AMD64

The engine-neutral `AS_SIMD_TARGET=x64` speed build now batches a one-load,
store-free mask count when its loop contains at most two vector ALU operations.
This is a cost check on the lowered loop, independent of function and source
names. In the 24-program application corpus, only `utf8Codepoints` changes;
the other 23 exported bodies are byte identical. Three independent counters
for ASCII bytes, high bytes, and zero bytes also take the same schedule.
Explicit engine profiles, ARM64 target builds, and the SIMD-free AMD64 fallback
retain their previous Wasm bodies.

Ryzen 5950X, 1 MiB buffers, 32 MiB per sample, nine paired samples in each
module order, pinned Twitter JSON input. Rates are MiB/s for the previous
engine-neutral build → new build; ratios are the geometric mean of both
orders. JavaScriptCore uses its shell.

| Counter | V8 | JavaScriptCore | Wago `227dfd64` |
| --- | ---: | ---: | ---: |
| UTF-8 code points | 36,714 → 60,774 (1.66×) | 35,353 → 45,842 (1.30×) | 31,901 → 33,614 (1.05×) |
| ASCII bytes | 38,026 → 64,419 (1.68×) | 44,297 → 61,330 (1.39×) | 33,422 → 35,145 (1.05×) |
| High bytes | 39,062 → 70,137 (1.79×) | 43,521 → 73,816 (1.69×) | 34,639 → 41,456 (1.20×) |
| Zero bytes | 39,442 → 69,494 (1.78×) | 43,164 → 74,278 (1.71×) | 35,189 → 46,721 (1.33×) |

The JavaScriptCore UTF-8 code-point pair differed by order (1.18× and
1.44×); its table entry is their geometric mean. All other paired ratios
are in the capture.

All counters passed exact counts on sparse and dense inputs, the batch
threshold, long spans, unaligned pointers, and page-edge trap checks. The
24-program corpus and the independent corpus passed Wago output checks.
An attempted native-window promotion was rejected: its Wago and V8 morphology
gain came with a 0.86× JavaScriptCore result. The
[capture](results/x64-cheap-scanners-20261219.tar.gz) contains exact Wasm,
inputs, hashes, paired receipts, and the rejected profile screen. Verify it:

```sh
mkdir -p build/x64-cheap-scanners
tar -xzf corpora/cohort/results/x64-cheap-scanners-20261219.tar.gz -C build/x64-cheap-scanners
node corpora/cohort/report-cheap-scanners.mjs build/x64-cheap-scanners
node corpora/cohort/check-cheap-scanner.mjs \
  build/x64-cheap-scanners/main/baseline.wasm \
  build/x64-cheap-scanners/main/candidate.wasm
node corpora/cohort/check-independent-scanners.mjs \
  build/x64-cheap-scanners/independent/baseline.wasm \
  build/x64-cheap-scanners/independent/candidate.wasm
```

Rebuild the application pair from source with `npm ci` and
`npm run build:transform`, then compile `corpora/applications/index.ts` with
`AS_SIMD_TARGET=x64`, `--config none --enable simd -O3 --exportRuntime
--transform ./transform`; add `AS_SIMD_BATCH_SINGLE=0` to the control.

The same four counters were also measured at 64 KiB on the Twitter fixture
and a repeating sequence of all 256 byte values. Each entry below is the
four-counter geometric mean, followed by the slowest individual ratio. Both
module orders had nine paired samples and 32 MiB of work per sample.

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Twitter | 1.89× (min 1.77×) | 1.67× (min 1.38×) | 1.14× (min 1.05×) |
| All bytes | 1.85× (min 1.77×) | 1.64× (min 1.38×) | 1.14× (min 1.04×) |

The [64 KiB capture](results/x64-cheap-scanners-64k-20261219.tar.gz)
contains exact modules, both inputs, all paired receipts, and hashes. After
extracting it to `build/x64-cheap-64`, verify each fixture with
`node corpora/cohort/report-cheap-scanners.mjs build/x64-cheap-64/twitter`
and the corresponding `allbytes` path. Both fixtures passed Wago output
checks for the 24-program and independent corpora.

## ARM64 target-only scanner batching

An `AS_SIMD_TARGET=arm64` speed build with no `AS_SIMD_ENGINE` now uses the
measured eight-vector scanner batch and count-misses reduction. This is a
shape-based transform of 11 byte scanners, including JSON punctuation,
CSV, UTF-8, and character-class counts. It does not use kernel names. The
other 13 exported application bodies are byte identical to the previous
target-only build. Explicit engine profiles, portable default builds, and
SIMD-free builds are byte identical to their respective controls.

The table gives candidate/control throughput geometric means across the
24-program application corpus and the 11 affected scanners. Each capture
uses nine samples per kernel in both module orders. M4 V8 and Bun JavaScriptCore
include phase zero at 64 KiB and phases zero and one at 1 MiB; Wago uses
phases zero and one at 1 MiB. The table shows the aligned 1 MiB capture;
the other placements agree within about 2% on the aggregate. The Wago
runner uses revision `227dfd64`.

| Host | Engine | All 24 | 11 scanners | Other 13 |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.585× | 2.684× | 1.015× |
| M4 Max | JavaScriptCore (Bun) | 1.667× | 3.119× | 0.981× |
| M4 Max | Wago | 1.105× | 1.245× | 0.998× |

On Ryzen 5950X, the same eight-vector x64 target-only batch made
`countEscapes` 0.560× as fast on V8 and 0.418× on the JavaScriptCore shell.
A simpler four-vector schedule recovered that scanner, and improved the
11-scanner mean by 1.168× on V8 and 1.107× on JavaScriptCore. It reduced
the scanner mean to 0.965× and 0.971× on Wago across the two placements.
The x64 target-only default therefore retains its previous schedule;
explicit x64 V8 and JavaScriptCore profiles still select their measured
simple schedule. This screen prevents an x64 Wago regression while keeping
the ARM64 cross-engine gain.

The [archive](results/target-only-scanners-479a9fcd.tar.gz) contains exact
Wasm, hashes, input fixture, paired receipts, and the rejected x64
alternatives. Extract it, then run
`python3 corpora/cohort/report-target-scanners.py <extracted>/target-only-scanners`.
The reporter checks every archived file hash, kernel set, pair order, and
sample count before reporting the ratios. To rebuild the ARM64 target-only
module from this revision, use:

```sh
atock -t build -- npm run build:transform
atock -t build -- env AS_SIMD_TARGET=arm64 node_modules/.bin/asc \
  corpora/applications/index.ts --config none --enable simd -O3 \
  --exportRuntime --transform ./transform -o build/arm64-target-only.wasm
atock -t test -- node corpora/check.mjs build/arm64-target-only.wasm
```

`AS_SIMD_BATCH_SINGLE=0 AS_SIMD_BATCH_MISSES=0` restores the previous
ARM64 target-only control. Use `AS_SIMD_TARGET=x64` for the unchanged x64
default. The archived receipts used the pinned Twitter fixture from
`json-as` revision `6714ad63`, with SHA-256
`584c28f40d3e00dd6aed43b80cec9f8df9e5c2c9967320f9c41c881fd02c4392`.

### Untargeted SIMD build on Ryzen

An additional AMD64 screen compared the ordinary build with no target or
engine hint against the same build with scanner batching disabled. The
modules were built at `7428baf3` with AssemblyScript 0.28.21 and `-O3`.
Both passed the 24-program output check on tails, unaligned spans, and
overlaps; the Wago runner also passed its `check` mode. The table reports
candidate/control throughput at 1 MiB, phase zero, with 32 MiB of work per
sample, nine paired samples, and both module orders on Ryzen 5950X. The
4 MiB screen in the archive gives the same conclusion. JavaScriptCore
measured the 11 scanner kernels through its shell; V8 and Wago measured all 24.

| Engine | 11 scanners | Other 13 | All 24 |
| --- | ---: | ---: | ---: |
| V8 14.6 (Node 26.4.0) | 1.171× | 0.998× | 1.074× |
| JavaScriptCore shell | 1.119× | — | — |
| Wago `227dfd64` | 0.986× | 0.999× | 0.993× |

The untargeted batch improves V8 and JavaScriptCore overall, but eight
scanners fall below parity on Wago. The cross-engine default remains as
measured; `AS_SIMD_TARGET=x64` selects the separate Wago-safe x64 schedule
for AMD64 deployments. This screen does not establish a universal scanner
gain. A same-run Wago sweep at 4 MiB compared counting hits or misses with
four or eight accumulators. The current eight-accumulator miss count was
best of those four choices (0.996× scanner mean versus 0.960×, 0.969×,
and 0.925× for hits-eight, misses-four, and hits-four). Separate `compare`
and `simple` schedules also lost to the current choice. The
[archive](results/untargeted-ryzen-7428baf3.tar.gz) includes the exact
Wasm modules, pinned input, hashes, and paired receipts. Verify the
extracted capture with:

```sh
python3 corpora/cohort/report-untargeted-ryzen.py \
  <extracted>/untargeted-ryzen
```

To rebuild the candidate and control from this revision, compile
`corpora/applications/index.ts` with `--config none --enable simd -O3
--exportRuntime --transform ./transform`. Leave `AS_SIMD_TARGET` and
`AS_SIMD_ENGINE` unset for both builds; set
`AS_SIMD_BATCH_SINGLE=0 AS_SIMD_BATCH_COUNT_MISSES=0` for the control.
`corpora/applications/run.mjs`, `corpora/cohort/measure-jsc-shell.js`, and
`corpora/stream-order/wago.go` are the three paired runners. Build the
Linux AMD64 Wago runner with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and
`corpora/json-as/digit-runs/build-wago.sh` at revision `227dfd64`.

### Four-mask SIMD plus GP popcount experiment

We also tested a structural mixed schedule for the same 11 scanners. It
kept each vector predicate and load in source order, packed four
`i8x16.bitmask` results into a `u64`, and counted their set bits with one
GP `i64.popcnt`. The rewrite changed exactly those 11 exported scanner
bodies; the other 13 were byte identical. The stock, default, and packed
variants agreed on all 24 outputs, unaligned spans, overlaps, and
page-edge traps. On M4 Max at 1 MiB, phase zero, with 32 MiB per sample
and nine paired samples in both module orders, the packed candidate was
uniformly slower than the current default:

| Runtime | 11 scanners | All 24 |
| --- | ---: | ---: |
| V8 | 0.451× | 0.694× |
| Bun JavaScriptCore | 0.380× | 0.642× |
| Wago `227dfd64` | 0.499× | 0.728× |

The candidate was rejected. The [compact archive](results/gp4-scanners-9aaf40dc.tar.gz)
contains its source patch against `9aaf40dc`, exact Wasm, pinned input,
hashes, and paired receipts. Run
`python3 corpora/cohort/report-gp-scan.py <extracted>/gp4-screen` to verify
the capture. To rebuild the candidate, apply the archived patch to that
base revision, run `npm ci && npm run build:transform`, and compile
`corpora/applications/index.ts` with `AS_SIMD_BATCH_SINGLE=gp4`, `-O3`,
`--enable simd`, `--exportRuntime`, and `--transform ./transform`.

### AMD64 two-input loop width screen

The x64 Wago profile normally groups four vectors in simple multi-input
loops. We tried widths 2, 8, and 16 using the general
`AS_SIMD_MULTI_STREAM_FACTOR` setting. Exactly six exported bodies changed:
PCM mix, PCM residual, luma blend, horizontal maximum, bitmap difference,
and RAID parity. All 24 programs agreed on tails, unaligned and overlapping
spans; the Ryzen Wago runner also passed its output check.

Paired Wago samples on Ryzen 5950X used the pinned Twitter fixture, phase-zero
buffers, 32 MiB of work per sample, nine samples, and both module orders.
The ratios below compare the six changed maps with the current width-four
profile. All three alternatives lost overall at both sizes, so the default
stays at four. Width eight improved rounded byte average by about 4–5%, but
slowed the other maps, including RAID parity.

| Input size | Width 2 | Width 8 | Width 16 |
| --- | ---: | ---: | ---: |
| 64 KiB | 0.918× | 0.978× | 0.990× |
| 1 MiB | 0.928× | 0.989× | 0.983× |

The [88 KiB archive](results/x64-width-screen-9e201c55.tar.gz) contains
the exact six Wasm modules, input, hashes, and paired receipts; its SHA-256
is `7d5e789a6a91ae551f4887f6f0f252e338d02412cdb5f0da0861e507b1509485`.
Extract it to a directory and run
`node corpora/cohort/report-x64-width-screen.mjs <directory>` to verify the
capture and per-program rates. Build from `9e201c55` with
`node corpora/cohort/build-x64-width-screen.mjs`; the pinned Wago runner
is revision `227dfd64`. The measurement script is
`corpora/cohort/measure-x64-width-screen.sh`.

### AMD64 target-only signed SWAR saturation

The SIMD-free `AS_SIMD_TARGET=x64` speed build now uses the general
`multiply-mask-word` signed saturation stream when no engine is specified.
The 24-program build changes only the `pcmMix` exported body; native SIMD
and an explicit `AS_SIMD_WORD_SAT_STREAM=0` reproduce their previous
modules byte for byte. The corpus oracle checks all 24 programs on tails,
unaligned pointers, and overlapping spans, and the PCM trap test checks
partial writes at memory boundaries. An independent signed byte and
halfword saturation corpus checks lane results and trap prefixes. The
Ryzen Wago runner also passed its output check.

The table is `pcmMix` candidate/control throughput on Ryzen 5950X with
the pinned Twitter input, 32 MiB of work per sample, nine samples, and
both module orders. V8 and Wago also cover a one-byte buffer shift.
JavaScriptCore uses the shell runner and was measured at aligned addresses.

| Runtime | 64 KiB aligned | 1 MiB aligned | 1 MiB shifted |
| --- | ---: | ---: | ---: |
| V8 | 1.22× / 1.25× | 1.26× / 1.24× | 1.20× / 1.21× |
| JavaScriptCore | 1.11× / 1.11× | 1.11× / 1.04× | — |
| Wago `227dfd64` | 1.22× / 1.21× | 1.20× / 1.21× | 1.33× / 1.23× |

The [128 KiB archive](results/x64-swar-saturation-dd22da5e.tar.gz)
contains the exact modules, input, hashes, Wago output check, and raw
paired receipts. Its SHA-256 is
`82337bd88a70a01e8907721d1617b5b631ee0dad9e7d72423f99e6261e42f32d`.
Extract it and run
`node corpora/cohort/report-x64-swar-saturation.mjs <directory>` to
verify every file hash, module order, 24-kernel set, sample median, and
ratio. `node corpora/cohort/check-x64-swar-saturation.mjs` rebuilds the
default, explicit, and disabled profiles and checks code scope and traps.
The previous untargeted portable saturation screen above remains relevant:
the M4 Wago regression is why this preset requires `AS_SIMD_TARGET=x64`.

### Large-buffer unary schedule guard

An additional screen compared the portable four-vector input pipeline with
the compact adaptive loop for seven single-input maps at 1 MiB. The same
Wasm modules and Twitter input ran on all three M4 engines. Ratios are
adaptive/current throughput across both module orders.

| Engine | Aligned seven-map mean | Phase-one seven-map mean |
| --- | ---: | ---: |
| V8 | 1.133× | 1.358× |
| JavaScriptCore (Bun) | 0.993× | 0.981× |
| Wago | 0.529× | 0.735× |

The adaptive loop improves V8, but reduces Wago throughput sharply; the
portable default retains the pipeline. The explicit ARM64 V8 profile can
continue to use its own measured cutoff. [Exact modules, input, hashes,
and paired samples](results/portable-adaptive-efc2ca49.tar.gz) can be checked
with `python3 corpora/cohort/report-portable-adaptive.py
<extracted>/portable-adaptive`. The adaptive build sets
`AS_SIMD_UNARY_STREAM_SCHEDULE=0 AS_SIMD_STREAM_FACTOR=adaptive`.

## Portable rolling byte windows

The portable speed profile now selects a two-vector rolling schedule for
eligible byte-window loops of at least 64 KiB. The matcher proves the
window loads, destination range, overlap, and trap-safe execution before
selecting the loop; shorter and unmatched spans use the previous path.
The rule has no source or function names. It selects the three-tap maximum,
minimum, and XOR parity examples in `corpora/byte-windows/index.ts` and the
horizontal maximum in the 24-program application corpus. SIMD-free output
is byte identical to the prior build.

These are paired throughput ratios to the previous portable native module
at `b95672c6`. The application table measures the horizontal maximum and
combines nine samples in both module orders at each size. Node, Bun, and
Wago used buffer phase zero; the Ryzen JavaScriptCore shell used its
managed allocation, 64 MiB rounds, and
2,048 warmup calls; the other engines used 8 MiB rounds.

| Host | Engine | 64 KiB | 1 MiB |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 1.15× | 1.04× |
| M4 Max | JavaScriptCore (Bun) | 1.13× | 1.21× |
| M4 Max | Wago | 2.38× | 2.59× |
| Ryzen 9 5950X | V8 | 1.44× | 1.45× |
| Ryzen 9 5950X | JavaScriptCore (`jsc`) | 1.04× | 1.06× |
| Ryzen 9 5950X | Wago | 1.74× | 1.92× |

The separate three-window corpus at 1 MiB qualifies the other matched
operations. Each cell is selected/control throughput.

| Host and engine | Maximum | Minimum | XOR parity |
| --- | ---: | ---: | ---: |
| M4 V8 | 1.04× | 1.06× | 1.02× |
| M4 JavaScriptCore | 1.21× | 1.18× | 1.00× |
| M4 Wago | 2.60× | 2.60× | 2.60× |
| Ryzen V8 | 1.14× | 1.18× | 1.16× |
| Ryzen JavaScriptCore | 0.92× | 1.03× | 0.93× |
| Ryzen Wago | 1.63× | 1.89× | 1.91× |

Ryzen JavaScriptCore has a repeatable 7–8% loss on maximum and XOR parity
in this corpus; its application-corpus orders disagree, so the 1.04–1.06×
figures there are uncertain. The portable schedule is a cross-engine
throughput tradeoff, not a universal win. The selected horizontal maximum
is 2.57× stock SIMD on M4 Wago and 1.92× on Ryzen Wago at 1 MiB. The
24-program Wago geometric mean improves by 4.4% and 0.9%, respectively,
because only one exported application body changes. Module size grows
from 15,525 to 15,761 bytes.

The [exact modules, input, hashes, alternative schedules, and raw paired
receipts](results/portable-windows-b95672c6.tar.gz) can be replayed with
`node corpora/cohort/report-portable-windows.mjs <extracted>/portable-windows`.
The archive includes the JavaScriptCore shell runner. Build the application
modules from `corpora/applications/index.ts` with
`--config none --enable simd -O3 --exportRuntime --transform ./transform`;
`AS_SIMD_NATIVE_WINDOWS=0` produces the archived control for this corpus.
Build the three-window corpus from `corpora/byte-windows/index.ts` with the
same flags. Run `corpora/check.mjs`,
`corpora/stream-order/traps.mjs --prime-heap --large-groups`, and
`corpora/byte-windows/check-native.mjs --large` before measuring under
`atock`.

## Current portable native versus stock and handwritten SIMD

At `70b5bf01`, the 24-program cohort compared the current portable native
module directly with stock and handwritten SIMD. The stock and handwritten
modules were byte identical across the archived ARM64 and AMD64 builds;
the current portable module and fixture hashes match the portable batching
qualification below. All three modules passed the output, tail, unaligned,
and overlap oracle. The table shows geometric-mean input MiB/s across
24 programs at 1 MiB, with paired samples in both module orders.

| Host | Engine | Stock MiB/s | Portable MiB/s | Versus stock | Versus handwritten | Programs ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 19,258 | 46,025 | 2.39× | 1.80× | 11/24 |
| M4 Max | JavaScriptCore | 18,166 | 47,368 | 2.61× | 1.74× | 11/24 |
| M4 Max | Wago | 13,499 | 33,154 | 2.46× | 1.20× | 11/24 |
| Ryzen 9 5950X | V8 | 17,359 | 34,794 | 2.00× | 1.73× | 15/24 |
| Ryzen 9 5950X | JavaScriptCore | 18,614 | 34,249 | 1.84× | 1.12× | 15/24 |
| Ryzen 9 5950X | Wago | 13,853 | 25,632 | 1.85× | 1.04× | 18/24 |

At 64 KiB, the portable/stock means range from 1.76× on Ryzen Wago to
3.03× on M4 JavaScriptCore. The complete [modules, fixture, manifests,
and raw receipts](results/current-70b5bf01-portable.tar.gz) can be replayed
with `node corpora/cohort/report-current-portable.mjs <extracted>/current-portable`.
That reporter rechecks hashes, both module orders, nine samples, all 24
names, and the 64 KiB and 1 MiB summaries. The exact current head still
has broad room for improvement: eight M4 V8 programs are below stock at
1 MiB, including pointwise magnitude, brightness, and threshold maps at
0.86–0.88×. Ryzen Wago reaches 1.04× handwritten on the geometric mean.

## Portable single-input SIMD pipeline

The portable SIMD speed profile now selects the existing four-vector
single-input load pipeline for spans of at least 64 KiB. Its general loop
matcher changes six maps: PCM magnitude, luminance adjustment, image
thresholding, floating-point gain and bias, and complex conjugation.
It proves complete spans and forward-safe overlap before moving a load
ahead of the current stores. The previous grouped loop handles other
addresses and shorter spans. SIMD-free builds do not select this path.
`AS_SIMD_UNARY_STREAM_SCHEDULE=0` restores the prior portable native
module; explicit unroll and stream controls retain their precedence.

The table gives the six-map geometric-mean throughput ratio to the prior
portable module at `9d2fd42e`. Every ratio combines nine samples in both
module orders. Phase 1 moves each buffer one byte off its aligned address.

| Host | Engine | Aligned 64 KiB | Aligned 1 MiB | Phase 1, 1 MiB |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 0.99× | 1.00× | 1.01× |
| M4 Max | JavaScriptCore | 1.00× | 1.01× | 0.98× |
| M4 Max | Wago | 1.46× | 1.51× | 0.99× |
| Ryzen 9 5950X | V8 | 1.02× | 1.01× | 1.00× |
| Ryzen 9 5950X | JavaScriptCore | 1.01× | 1.00× | 1.00× |
| Ryzen 9 5950X | Wago | 1.07× | 1.05× | 1.02× |

In a direct aligned 1 MiB Wago comparison, the full 24-program portable
cohort reaches 2.72× stock SIMD on M4, with 17/24 programs at 1.5×,
and 1.89× stock on Ryzen. The six changed M4 maps reach 1.95–2.20×
stock SIMD. A repeat of the phase-1 M4 JavaScriptCore comparison changed
the six-map ratio from 0.98× to 1.03×; treat that small difference as
measurement variation. The portable module grows by 1,930 bytes (14%).
Outputs, aliases, tails, and writes before traps match the prior module.

[Modules, input, hashes, and raw paired receipts](results/portable-unary-9d2fd42e.tar.gz)
can be replayed with
`node corpora/cohort/report-portable-unary-pipeline.mjs <extracted>/portable-unary`.
The archive includes the slower `end4` schedule for comparison. Build the
selected module from `corpora/applications/index.ts` with
`--config none --enable simd -O3 --exportRuntime --transform ./transform`;
set `AS_SIMD_UNARY_STREAM_SCHEDULE=0` to build the control. Use
`corpora/check.mjs` and `corpora/stream-order/traps.mjs --prime-heap --large-groups`
to verify both, then measure them in both orders under `atock`.

## Portable scanner batching default

The portable speed profile now batches independent `popcnt(bitmask(...))`
counts in eight SIMD accumulators and counts a complement once per batch
for eligible byte inequalities. This applies to 11 ordinary AssemblyScript
scanners, including UTF-8, JSON, CSV, and character classes. It uses the
existing proof of independent predicates, memory bounds, and lane masks;
the original loop handles short inputs and tails. The tuned engine profiles
retain their selected schedules. `AS_SIMD_BATCH_SINGLE=0` restores the
previous portable native module byte for byte.

These ratios compare the new portable native module with the previous
portable native module at `ce6de8fc`, using the same compiler and Twitter
fixture. Nine samples in both module orders give each per-program ratio;
columns show geometric means across the 11 changed scanners and all 24
programs. Wago used revision `227dfd64`.

| Host | Engine | 64 KiB scanners | 64 KiB cohort | 1 MiB scanners | 1 MiB cohort |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 2.67× | 1.56× | 2.68× | 1.58× |
| M4 Max | JavaScriptCore | 3.09× | 1.68× | 3.09× | 1.68× |
| M4 Max | Wago | 1.22× | 1.09× | 1.26× | 1.11× |
| Ryzen 9 5950X | V8 | 1.17× | 1.08× | 1.16× | 1.07× |
| Ryzen 9 5950X | JavaScriptCore | 1.10× | 1.03× | 1.09× | 1.05× |
| Ryzen 9 5950X | Wago | 0.99× | 1.00× | 0.98× | 0.99× |

The 1 MiB AMD64 Wago result is a 2.1% loss across the changed scanners
and 1.3% across the cohort. AMD64 JavaScriptCore also loses 6–7% on the
individual URI and Base64 scanners at 1 MiB, despite its overall gain.
These are measured tradeoffs of one portable binary across engines.
The output and trap checks passed, and the SIMD-free default and disabled
optimizer modules remain byte identical to the previous revision.

[Modules, fixture, hashes, and raw paired receipts](results/portable-batch-ce6de8fc.tar.gz)
can be verified after extraction with
`node corpora/cohort/report-portable-batch.mjs <extracted>/portable-batch`.
The archive also keeps the four-, simple-, and eight-accumulator screen.
To rebuild the selected module, compile `corpora/applications/index.ts`
with `--config none --enable simd -O3 --exportRuntime --transform ./transform`;
compile the old control with `AS_SIMD_BATCH_SINGLE=0`. Run
`corpora/check.mjs` and `corpora/stream-order/traps.mjs --prime-heap --large-groups`
against both modules before timing with `corpora/applications/run.mjs`
in both module orders. Use `atock` for builds, tests, and timing.

## Scalar window schedule screen at `2c4c27db`

The portable SIMD-free three-tap horizontal maximum uses paired GP-word
loads and borrow-based byte extrema. Four general alternatives were screened
across the 24-program cohort: separate loads
(`AS_SIMD_WORD_WINDOW_PAIR_LOADS=0`), sampled half-range dispatch
(`AS_SIMD_WORD_WINDOW_HALF_RANGE=sample`), guarded byte extrema
(`AS_SIMD_WORD_EXTREMA_BORROW=0`), and multiplication-expanded borrow masks
(`AS_SIMD_WORD_EXTREMA_BORROW=1`). All variants passed the application oracle
for tails, unaligned addresses, and overlapping buffers, and validated as
SIMD-free Wasm.
The table shows candidate/control throughput from nine samples in each module
order at 1 MiB. The host had concurrent virtualization and Wago activity.

| M4 engine | Separate loads: horizontal maximum | Separate loads: cohort | Half-range: horizontal maximum | Half-range: cohort |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.934× | 0.997× | 1.017× | 0.998× |
| JavaScriptCore | 0.936× | 0.997× | 1.029× | 0.999× |

| M4 engine | Guarded extrema: horizontal maximum | Guarded extrema: cohort | Multiply masks: horizontal maximum | Multiply masks: cohort |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.922× | 0.996× | 1.015× | 1.002× |
| JavaScriptCore | 0.938× | 0.998× | 1.031× | 0.998× |

The separate-load schedule loses on the matched kernel in both engines.
The guarded extrema schedule also loses on that kernel. Half-range dispatch
and multiplication-expanded masks do not improve the cohort, so the portable
default stays unchanged. These are scalar-only captures; they do not qualify Wago or
AMD64. The [archive](results/window-scalar-2c4c27db.tar.gz) contains the exact
five modules, input fixture, hashes, and paired receipts. To reproduce,
compile `corpora/applications/index.ts` with `--config none --disable simd
-O3 --exportRuntime --transform ./transform`, then set each option above for the
candidate modules. Run `corpora/check.mjs` on the five modules and
`corpora/applications/run.mjs` with the captured input in both module orders
under `atock -t bench`. After extracting the archive, run
`python3 corpora/cohort/report-window-scalar.py <extracted>/window-screen` to
verify every file hash, module order, input hash, kernel name, sample median,
and the summary ratios.

## Portable signed saturation schedule screen

The default SIMD-free build leaves grouped signed saturation off when no
target or engine is selected. At `f6114082`, two general schedules were
compiled from the full corpus using `AS_SIMD_WORD_SAT_STREAM=bound` and
`AS_SIMD_WORD_SAT_STREAM=multiply-mask-word`. Only `pcmMix` changed among
the 24 exported kernels. Both candidates passed the output and overlap
oracle, and both validated with SIMD disabled. The table gives the paired
`pcmMix` throughput relative to the unchanged portable build at 1 MiB;
each figure combines nine samples in both module orders.

| Host | Engine | `bound` | `multiply-mask-word` |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 1.28× | 1.27× |
| M4 Max | JavaScriptCore | 1.21× | 1.21× |
| Ryzen 9 5950X | V8 | 1.22× | 1.33× |
| Ryzen 9 5950X | JavaScriptCore | 0.92× | 1.00× |
| M4 Max | Wago | — | 0.95× |

The portable default stays unchanged: `bound` regresses on Ryzen JSC and
`multiply-mask-word` regresses on M4 Wago. The 72 KiB
[archive](results/portable-saturation-f6114082.tar.gz) contains the three
modules, their hashes, input hash, and all paired receipts. Reproduce the
candidate builds with `corpora/cohort/build.mjs`'s AssemblyScript flags plus
either environment setting above, then run `corpora/check.mjs`, validate
with `wasm-tools validate --features all,-simd,-relaxed-simd`, and measure
with `corpora/applications/run.mjs` in both module orders. The Wago pair
uses `current-cohort` with `AS_SIMD_COHORT_SWAR_ONLY=1`, the archived
portable module as `polyfill.wasm`, and the mask candidate as
`swar-portable.wasm`.

## December 18 current-revision diagnostic

At `f6114082`, the M4 Max and Ryzen 9 5950X rebuilt the same 24 programs
with AssemblyScript 0.28.21. Every profile passed the output oracle;
SIMD-free modules validated with SIMD disabled. The portable modules are
byte identical across the two architecture builds. These 1 MiB, phase-zero
rates are geometric means of nine samples in both module orders. Native
pairs processed 8 MiB per sample. JavaScript SIMD-free pairs processed 1 MiB;
Wago measured every profile in 8 MiB rounds.

| Host | Engine | Tuned native / stock | Portable native / stock | Tuned SWAR / stock | Portable SWAR / stock |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 2.51× | 1.52× | 0.89× | 0.69× |
| M4 Max | JavaScriptCore | 2.71× | 1.55× | 0.92× | 0.62× |
| M4 Max | Wago | 3.01× | 2.08× | 0.87× | 0.74× |
| Ryzen 9 5950X | V8 | 2.03× | 1.93× | 0.42× | 0.46× |
| Ryzen 9 5950X | JavaScriptCore | 1.98× | 1.76× | 0.46× | 0.45× |
| Ryzen 9 5950X | Wago | 1.69× | 1.58× | 0.46× | 0.48× |

Three-tap morphology is the weakest tuned SIMD-free program on five of the
six host and engine pairs; on M4 Wago, PCM mixing is weaker. This makes
packed window extrema and saturation the next broad fallback candidates.
The AMD64 JavaScriptCore capture used Bun 1.4.5; M4 used Bun 1.4.0. Both
hosts used Node 26.4.0 and pinned Wago `227dfd64`.

The same portable native module was also screened at unroll widths 1, 2,
and 8 against its four-vector default. The table gives the 24-program
geometric-mean ratio to that default:

| Host and engine | Width 1 | Width 2 | Width 8 |
| --- | ---: | ---: | ---: |
| M4 V8 | 1.018× | 0.991× | 0.993× |
| M4 JavaScriptCore | 0.996× | 1.009× | 0.946× |
| M4 Wago | 0.910× | 0.963× | 1.034× |
| Ryzen V8 | 0.915× | 0.998× | 0.999× |

The width-one build improved M4 V8 `vectorGain` by 7%, but reduced the
same kernel to 0.72× on M4 Wago and 0.64× on Ryzen V8. The portable
four-vector default remains the better cross-engine compromise.

[Exact modules, manifests, fixture, and raw paired receipts](results/current-f6114082-diagnostic.tar.gz).
Extract the archive to `build/cohort-replay`, then run
`node corpora/cohort/report-current-diagnostic.mjs build/cohort-replay`.
The reporter checks every module and input hash, all 24 names, sample
counts, and the cross-architecture identity of the portable modules.

## Current ARM64 SIMD-free baseline at `4e0e7e75`

AssemblyScript 0.28.21 rebuilt all nine profiles and checked their exact
outputs, tails, unaligned addresses, and overlapping spans. The five native
module hashes match the verified ARM deployment at `1d3b0e0d`, so its native
measurements still describe this build. The three optimized SIMD-free module
hashes changed; the older SIMD-free rates do not describe this build.

The M4 Max ran fresh paired 1 MiB V8 and JavaScriptCore SIMD-free comparisons,
in both module orders, under `atock`. Geometric means below combine the two
order medians per program, then the 24 programs.

| Runtime | Optimized SWAR / direct polyfill | Optimized SWAR / stock SIMD | Optimized SWAR / handwritten SIMD | At least 1.5× stock |
| --- | ---: | ---: | ---: | ---: |
| V8 | 145.02× | 0.88× | 0.67× | 10/24 |
| JavaScriptCore | 121.59× | 0.86× | 0.55× | 11/24 |

The weakest SIMD-free cases are pointwise arithmetic and byte permutation.
For example, the V8 aligned forward ratios against stock SIMD are 0.29× for
`pcmMix`, 0.14× for `morphologyHorizontalMax`, and 0.34× for
`packedByteSwap`. The JavaScriptCore capture had heavy concurrent CPU load
(`java` and a virtual machine); use its result as a diagnostic baseline until
a quiet repeat is available. The [manifest and raw paired samples](results/deployment/4e0e7e75-swar-refresh/arm64)
preserve module and input hashes and host snapshots for rechecking.

To reproduce the build and comparison, recover the pinned Twitter input shown
in the command block below, then run:

```sh
atock -t test -- env AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR=build/cohort-current/arm64 node corpora/cohort/build.mjs arm64
for engine in v8 jsc; do
  atock -t bench -d "as-simd: ARM64 $engine SIMD-free cohort" -e 8m -- env \
    AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIRECT_SWAR=1 \
    AS_SIMD_COHORT_ROUND_BYTES=1048576 AS_SIMD_COHORT_SWAR_ROUND_BYTES=1048576 \
    AS_SIMD_COHORT_DIR=build/cohort-current/arm64 \
    sh corpora/cohort/measure.sh arm64 build/twitter.min.json \
      build/cohort-current/arm64/results "$engine" /dev/null 1048576
done
```

## Ryzen SIMD-free refresh at `52343dff`

AssemblyScript 0.28.21 rebuilt the nine profiles and validated all
24 outputs, including tails, unaligned addresses, and overlapping spans.
The direct polyfill and three tuned SWAR builds also validated with
SIMD and relaxed SIMD disabled. The Ryzen 9 5950X ran both module
orders on logical CPU 2 with Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`.

The rates are geometric means for the aligned 1 MiB inputs, in
MiB/s. The SWAR and polyfill columns come from their head-to-head
pairs. The ratios against stock and handwritten SIMD use their own
pairs, which have different rates.

| Runtime | Direct polyfill | Optimized SWAR | SWAR vs. polyfill | SWAR vs. stock SIMD | SWAR vs. handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 74 | 6,033 | 78.65× | 0.43× | 0.36× |
| JavaScriptCore | 86 | 6,748 | 78.15× | 0.45× | 0.30× |
| Wago | 34 | 3,725 | 109.20× | 0.60× | 0.53× |

Wrapping halfword residual reached 0.54×, 0.58×, and 0.93× stock
SIMD on V8, JavaScriptCore, and Wago respectively. Signed PCM mix
reached 0.22×, 0.23×, and 0.65×. The
[verified direct capture](results/deployment/ryzen-swar-52343dff/x64)
includes 64 KiB results, all 24 kernels, module hashes, and raw
samples. Set `AS_SIMD_COHORT_NATIVE_ENGINES=` to reproduce the
direct sweep alone.

## Ryzen V8 and JavaScriptCore refresh at `34fd3619`

AssemblyScript 0.28.21 rebuilt and checked all nine profiles against
the full 24-program oracle. The Ryzen 9 5950X ran the changed V8 and
JavaScriptCore profiles on logical CPU 2. The native 1 MiB results are
geometric means in MiB/s of input.

| Runtime | Placement | as-simd MiB/s | vs. stock SIMD | vs. handwritten | ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Aligned | 36,562 | 2.05× | 1.76× | 14/24 |
| V8 | Offset 1 | 31,413 | 2.06× | 1.72× | 15/24 |
| JavaScriptCore | Aligned | 34,754 | 1.94× | 1.18× | 11/24 |
| JavaScriptCore | Offset 1 | 32,610 | 1.92× | 1.17× | 11/24 |

In the separate aligned SIMD-free pairs at 1 MiB, optimized SWAR
reached 6,406 MiB/s on V8 and 6,970 MiB/s on JavaScriptCore. It ran
95.71× and 81.84× as fast as the direct polyfill and reached 0.41×
and 0.43× the stock SIMD throughput measured in those pairs.
[Raw timings and module hashes](results/deployment/ryzen-js-34fd3619/x64).

## ARM deployment refresh at `1d3b0e0d`

The refresh rebuilt and checked all nine profiles against the previous
application manifests. Both module orders ran again on M4 Max. The new
native capture covers Wago. The direct SIMD-free capture covers V8,
JavaScriptCore, and Wago at the aligned placement.

| Wago input | Placement | as-simd MiB/s | vs. stock SIMD | vs. handwritten | ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: |
| 64 KiB | Aligned | 38,183 | 2.97× | 1.53× | 24/24 |
| 64 KiB | Offset 1 | 34,343 | 2.70× | 1.39× | 18/24 |
| 1 MiB | Aligned | 44,765 | 3.21× | 1.57× | 23/24 |
| 1 MiB | Offset 1 | 40,653 | 2.96× | 1.46× | 21/24 |

At 1 MiB, optimized SWAR reached 16,738 MiB/s on V8, 17,352 on
JavaScriptCore, and 11,239 on Wago. In the aligned direct comparison,
those were 0.86×, 0.92×, and 0.84× stock SIMD respectively.
[Verified ARM capture](results/deployment/1d3b0e0d/arm64).

Set `AS_SIMD_COHORT_NATIVE_ENGINES=wago` when running the deployment
measurement and report scripts to reproduce the runtime selection.

## Full deployment capture at `f243b126`

AssemblyScript 0.28.20 built all nine profiles. The full 24-program
oracle checked outputs, tails, unaligned addresses, and overlap on both
targets. Feature validation accepted the direct polyfill and all three
optimized SWAR modules with SIMD and relaxed SIMD disabled.

The 1 MiB results below are geometric means in MiB/s of input. Phase 0
aligns the buffers to 64 bytes. Phase 1 shifts the base by one byte.
Native pairs use 8 MiB of input per round, in both module orders.

| M4 Max runtime | Phase | as-simd MiB/s | vs. stock SIMD | vs. handwritten SIMD | ≥1.5× stock |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 48,450 | 2.50× | 1.88× | 11/24 |
| V8 | 1 | 46,532 | 2.47× | 2.01× | 11/24 |
| JavaScriptCore | 0 | 48,951 | 2.65× | 1.80× | 11/24 |
| JavaScriptCore | 1 | 47,841 | 2.65× | 1.78× | 11/24 |
| Wago | 0 | 43,349 | 3.16× | 1.56× | 23/24 |
| Wago | 1 | 39,963 | 2.98× | 1.47× | 21/24 |

| Ryzen 9 5950X runtime | Phase | as-simd MiB/s | vs. stock SIMD | vs. handwritten SIMD | ≥1.5× stock |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 37,969 | 2.04× | 1.76× | 14/24 |
| V8 | 1 | 34,235 | 2.06× | 1.70× | 14/24 |
| JavaScriptCore | 0 | 38,098 | 2.03× | 1.17× | 16/24 |
| JavaScriptCore | 1 | 32,873 | 1.88× | 1.19× | 11/24 |
| Wago | 0 | 28,332 | 2.15× | 1.17× | 22/24 |
| Wago | 1 | 24,543 | 2.61× | 1.15× | 24/24 |

The direct SIMD-free comparison uses separate aligned pairs with
1 MiB per round. Native rates in this table come from those pairs.

| M4 Max runtime | Stock SIMD | Direct polyfill | Optimized SWAR | SWAR vs. stock SIMD | SWAR vs. polyfill |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 19,348 | 116 | 16,923 | 0.86× | 146.4× |
| JavaScriptCore | 18,884 | 140 | 17,639 | 0.92× | 124.7× |
| Wago | 13,051 | 94 | 11,345 | 0.87× | 120.6× |

| Ryzen 9 5950X runtime | Stock SIMD | Direct polyfill | Optimized SWAR | SWAR vs. stock SIMD | SWAR vs. polyfill |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 15,868 | 41 | 5,852 | 0.38× | 109.3× |
| JavaScriptCore | 17,638 | 46 | 6,424 | 0.41× | 139.2× |
| Wago | 6,445 | 33 | 3,625 | 0.56× | 111.3× |

The native geometric means clear 1.5× stock SIMD on both hosts across
all runtime and layout combinations in the native pairs. The 1 MiB
JavaScript runs reach 1.5× on 11–16 of 24 kernels. Several single-operation maps remain close
to stock SIMD, including PCM residual and bitmap difference on V8.
At 1 MiB the SIMD-free V8 PCM mix and residual reach 0.21× and
0.20× stock SIMD. Their generated loops process one vector per
iteration with two 64-bit results.

The captures include 64 KiB results, module hashes, host snapshots,
and measurements from both module orders. Both used Node 26.4.0,
Bun 1.4.0, and Wago at `227dfd64`. The M4 Max ran on AC power.
The Ryzen task ran on logical CPU 2 over the persistent remote
connection. Its host snapshot recorded concurrent wasm.fyi processes.
[M4 capture](results/deployment/f243b126/arm64) ·
[Ryzen capture](results/deployment/f243b126/x64).

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
for arch in arm64 x64; do
  capture="corpora/cohort/results/deployment/f243b126/$arch"
  atock -t test -- node corpora/cohort/verify-current.mjs --capture="$capture" build/twitter.min.json
done
```

### Reuse timings when the Wasm matches

Build the current revision for both targets with
`AS_SIMD_COHORT_SWAR=1`. The replay checks the bytes of every Wasm
module in each archived comparison and verifies the payload, samples,
and all 24 kernel rates. An engine or layout whose build changed needs a
fresh run. Use the original runner and host when comparing the resulting
timings with new measurements.

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
for arch in arm64 x64; do
  AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR="build/cohort-continuity/$arch" \
    atock -t test -- node corpora/cohort/build.mjs "$arch"
  node corpora/cohort/verify-current.mjs --matching-runs --revision=f243b126 \
    --capture="corpora/cohort/results/deployment/f243b126/$arch" \
    --against=build/cohort-continuity build/twitter.min.json
done
```

The [arm64 and x64 manifests for ed7c2f6f](results/code-identity-ed7c2f6f/)
matched 20 archived timing rows. They cover native V8 and JavaScriptCore
on arm64 and native V8, JavaScriptCore, and Wago on x64, at both
alignments and payload sizes. Native arm64 Wago and all six mixed
native/SWAR host and runtime pairs require fresh timing.

The [arm64 and x64 manifests for 8144991b](results/code-identity-8144991b/)
passed the 24-program oracle for all nine profiles on each target. The
replay matched 16 native timing rows, covering arm64 V8 and JavaScriptCore
and x64 JavaScriptCore and Wago at both placements and sizes. The arm64
Wago and x64 V8 native modules changed. All six SIMD-free profiles
also changed, so their throughput requires fresh capture.

To plan a refresh from multiple captures, pass their directories in
newest-first order. The planner replays the raw samples for each exact
Wasm match and prints one JSON record per runtime and placement. Older
captures without a summary or raw samples are skipped with a diagnostic.
`reuse` records include the prior capture, throughput, per-kernel
ratios against stock and handwritten SIMD, and the kernels below each
target. `measure` records identify the remaining work. The direct
SIMD-free comparison uses its own paired stock and handwritten timings.
Set `AS_SIMD_COHORT_NATIVE_ENGINES` and `AS_SIMD_COHORT_SWAR_ENGINES`
to the space-separated runtime lists needed by the refresh. A blank
list skips that comparison. Use the same lists for measurement and
report generation.

Archive a completed refresh using those same runtime lists. The
archive command regenerates the summary from the raw receipts, verifies
the input and Wasm hashes, and writes the capture only after replay
succeeds.

```sh
AS_SIMD_COHORT_DIR=build/cohort-continuity/x64 AS_SIMD_COHORT_NATIVE_ENGINES=v8 \
  sh corpora/cohort/archive-deployment.sh x64 build/twitter.min.json \
  build/ryzen-refresh/results corpora/cohort/results/deployment/REVISION/x64
```

```sh
node corpora/cohort/plan-refresh.mjs build/cohort-continuity build/twitter.min.json \
  corpora/cohort/results/deployment/1d3b0e0d/arm64 \
  corpora/cohort/results/deployment/f243b126/arm64 \
  corpora/cohort/results/deployment/f243b126/x64
```

## Packed subtraction in streaming maps

On ARM64, the SIMD-free V8 and JavaScriptCore profiles now group
wrapping halfword subtraction over two advancing input pointers.
The hot loop advances one destination cursor and derives the source
addresses from two fixed displacements. The optimizer checks whole
spans before grouping loads and stores. The ordered loop handles
tails, potential traps, and overlap with a later input read.

The following multipliers compare the relative-cursor experiment
against the previous optimized SWAR build. Rates combine both
module orders and cover 64 KiB and 1 MiB at both byte placements.

| Runtime | Halfword subtraction | Rounded byte average |
| --- | ---: | ---: |
| V8 | 1.21–1.30× | 0.69–0.73× |
| JavaScriptCore | 1.10–1.33× | 0.62–0.76× |

Forward and end-relative cursors also improved halfword subtraction,
and both slowed rounded byte average. The default selects only
the measured two-input halfword subtraction form. Its exported
body matches the timed relative-cursor variant in both runtimes.
The 24-program x64 builds and the other ARM64 module profiles
match the earlier binaries byte for byte. The gain here is over
prior SWAR, and stock SIMD still leads on this kernel.
[Wasm hashes and raw paired samples](results/cursor-arithmetic-arm64).

Build the tuned cohort at the recorded revision to reproduce the
default modules. At that same revision, compile the sweep variants
using `AS_SIMD_WORD_CURSOR_ARITHMETIC=1` and set
`AS_SIMD_WORD_CURSOR_LAYOUT` to `forward`, `end`, or `relative`.
For example, the relative V8 variant uses the following command.

```sh
atock -t build -- env AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=v8 \
  AS_SIMD_WORD_CURSOR_ARITHMETIC=1 AS_SIMD_WORD_CURSOR_LAYOUT=relative \
  node_modules/.bin/asc corpora/applications/index.ts --config none \
  --disable simd -O3 --exportRuntime --transform ./transform -o build/v8-relative.wasm
```

The paired command is `node corpora/applications/run.mjs BASELINE CANDIDATE
PAYLOAD SIZE 8388608`, with Bun for JavaScriptCore and
`AS_SIMD_BUFFER_PHASE` set to `0` or `1`. Swap the modules for the
reverse order. Set `AS_SIMD_WORD_CURSOR_ARITHMETIC=0` to disable the
new default.

### AMD64 packed cursor maps

`AS_SIMD_WORD_CURSOR_MAPS=word` groups four vectors and stores each 64-bit
result as it is ready. `tile` computes two vectors before committing the
stores. Both use one advancing destination cursor and fixed source
displacements. They check all spans and keep the original vector order
for short inputs, potential traps, and overlap with a later input read.

The build checks all 24 application kernels and verifies code changes
in PCM residual, luma blend, bitmap difference, and RAID parity. The
manifest also records other changes in emitted bodies, including scratch
global renumbering after cleanup. The timing run compares both schedules
across all 24 kernels with stock SIMD, handwritten SIMD, and the previous SWAR
build at 64 KiB and 1 MiB, with aligned and one-byte-shifted buffers.

On Ryzen 5950X, the `word` schedule improved throughput over the previous
SWAR build by 3.3% on V8, 3.3% on JavaScriptCore, and 5.7% on Wago
(geometric mean across the cohort, both sizes, and both alignments).
Bitmap difference, PCM residual, and RAID parity improved in every
configuration. The x64 V8, JavaScriptCore, and Wago profiles now select
immediate stores for two-input AND-NOT, wrapping halfword subtraction,
and in-place XOR across three inputs. Luma blend delivered 65–90% of
the prior SWAR throughput and keeps its earlier schedule. Set
`AS_SIMD_WORD_CURSOR_MAPS=0` to disable the new profile. The
[archived results](results/word-cursor-maps/) include MiB/s for each
kernel and the stock and handwritten SIMD comparisons.

```sh
arch=x64
out=build/word-cursor-maps/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- sh -ec '
  npm run build:transform
  node corpora/cohort/build-word-cursors.mjs "$1" build maps
  cp ../json-as/assembly/__benches__/payloads/twitter.min.json "$2/input.bin"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner" corpora/stream-order/wago.go "$3"
' sh "$arch" "$out" "$revision"
atock -t bench -d 'as-simd: 24-program packed cursor maps' -e 3m -- sh -ec '
  export AS_SIMD_WORD_CURSOR_SWEEP=maps AS_SIMD_COHORT_ROUND_BYTES=4194304
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$1/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain hand control" \
      sh corpora/measure-paired-streams.sh "$1" word-cursor-layout "$2" word tile
  done
' sh "$out" "$revision"
sh corpora/div-compare/archive.sh "$arch" word-cursor-maps
atock -t test -- node corpora/cohort/build-word-cursors.mjs "$arch" verify-profile maps
```

## Ordered AMD64 cursor maps

The ordered schedules group four or eight consecutive SIMD stores and
keep the source program's load and store order within each group. Unlike
load-ahead schedules, they can group overlapping spans while preserving
the writes preceding a memory trap. They use the original loop for short
spans and 4 GiB linear memory. The `forward4` schedule advances the
individual cursors and compares the destination with its end address.
`relative4` and `relative8` hold the stream ends fixed and advance one
shared displacement toward zero.

The Ryzen 5950X sweep covered the full 24-program cohort on V8,
JavaScriptCore, and Wago at 64 KiB and 1 MiB, aligned and offset by one
byte. Eight kernel bodies changed. Geometric means for those eight
reached 0.921–0.965× the current V8 transform and 0.973–1.046× on
JavaScriptCore across sizes, placements, and candidates. Wago's forward
schedule reached 0.962–1.001×, and its shared-displacement schedules
reached 0.687–0.949×. In particular, V8 horizontal morphology lost
28–36%, where the existing sliding window uses fewer loads.

The separate Wago capture changes only the in-place XOR parity body.
Rates are MiB/s of input. The parity-only schedule remains opt-in
because the one-byte-offset 1 MiB case lost 3.0% against the current
transform.

| Input | Offset | Plain SIMD | Handwritten SIMD | as-simd | Ordered parity |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 64 KiB | 0 | 14,345 | 20,066 | 23,200 | 24,434 (1.053× as-simd) |
| 1 MiB | 0 | 15,513 | 21,782 | 26,146 | 26,188 (1.002×) |
| 64 KiB | 1 | 9,248 | 17,063 | 19,210 | 19,486 (1.014×) |
| 1 MiB | 1 | 8,754 | 16,899 | 20,018 | 19,415 (0.970×) |

The build compares all application outputs and the bytes written before
a trap. Qualification checks that the parity-only build changes exactly
the tested XOR body. Set `AS_SIMD_ORDERED_CURSOR_MAPS=forward4`,
`relative4`, or `relative8` to try the broad schedules, or `parity` for
the Wago AMD64 parity-only selection. The [capture](results/ordered-cursors-x64.tar.gz)
includes Wasm, input hashes, timing samples, and the six sweep and two
parity reports. Use the pinned Twitter fixture.

```sh
input=../json-as/assembly/__benches__/payloads/twitter.min.json
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/cohort/ordered-cursors.sh build "$1"
  sh corpora/cohort/ordered-cursors.sh qualify
' sh "$input"
atock -t build -- sh corpora/cohort/ordered-cursors.sh runner
atock -t bench -d 'as-simd: ordered AMD64 cursor maps' -- taskset -c 2 \
  sh corpora/cohort/ordered-cursors.sh measure
sh corpora/cohort/ordered-cursors.sh report
```

To reproduce the exact parity comparison, use `measure-selected` and
`report-selected` in the last two commands. To replay archived samples,
extract the capture, copy the pinned fixture as `input.json` alongside
`manifest.json`, and set `AS_SIMD_ORDERED_CURSOR_DIR` to that directory.

## Compact end-relative pipeline

`AS_SIMD_END_PIPELINE_LAYOUT=compact` shares the grouped loop body with
its final iteration. The exit runs before the next group's loads and
then commits the final pair. The duplicated layout executes a separate
copy of the grouped body on exit. Both use the same span and overlap
checks, visit groups in forward order, and resume the ordinary loop for
the tail.

The ARM64 comparison uses the pipelines already selected in each engine
profile. The AMD64 experiment forces `AS_SIMD_GROUPED_STORES=end4pipe`
in both layouts. Input data and module hashes are checked against the
receipts. The paired runner omits the layout comparison for byte-identical
modules.

```sh
arch=arm64
out=build/end-pipeline
mkdir -p "$out"
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$out/input.json"
atock -t build -- npm run build:transform
atock -t test -- node corpora/cohort/build-end-pipeline.mjs "$arch"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$out/$arch/runtime"
atock -t bench -d 'as-simd: compact pipeline application cohort' -e 6m -- \
  env PATH="$PATH" sh corpora/cohort/measure-end-pipeline.sh "$arch"
sh corpora/cohort/measure-end-pipeline.sh "$arch" report
```

The table shows the geometric mean of the compact layout's throughput
relative to the duplicated layout across the exports whose code changed.
The build verifies the full 24 programs in every affected profile.

| Host | Runtime | Changed exports | Wasm bytes saved | 64 KiB | 1 MiB |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 2 | 259 | 1.011× | 1.025× |
| M4 Max | JavaScriptCore | 0 | 0 | | |
| M4 Max | Wago | 11 | 1,711 | 0.978× | 1.005× |
| Ryzen 9 5950X | V8 | 5 | 373 | 1.011× | 1.012× |
| Ryzen 9 5950X | JavaScriptCore | 5 | 373 | 1.008× | 1.000× |
| Ryzen 9 5950X | Wago | 5 | 373 | 0.995× | 1.012× |

ARM64 V8 now selects the compact layout for the eight-vector saturating
16-bit mix pipeline. At 1 MiB PCM mix reached 39,046 MiB/s, 5.5%
faster than the duplicated layout in the paired run. It gained 3.3%
at 64 KiB. The selected cohort Wasm is 188 bytes smaller. The
`node corpora/cohort/build-end-pipeline.mjs arm64 verify-profile`
command checks that this export uses the measured body and verifies
the selected module against the corpus and trap oracles.

For M4 Wago at 1 MiB, the experimental compact layout moved RAID parity
from 27,022 to 27,849 MiB/s, or 1.49× stock SIMD. The same layout slowed
the 64 KiB workloads as a group and reduced the 1 MiB image threshold
rate by 5%. The AMD64 results compare forced end-relative pipelines.
[M4 manifests and samples](results/end-pipeline/arm64) ·
[Ryzen manifests and samples](results/end-pipeline/x64).

## Current module identity at `bebb9a57`

All nine AMD64 profiles rebuilt byte for byte against the Ryzen 9
5950X capture. Replaying the raw receipts reproduced all 18
summaries. Both target builds passed the 24-program output oracle
across tails, unaligned addresses, and overlap. Both targets also
passed Wasm validation with SIMD disabled for the direct and
optimized SIMD-free profiles.

The ARM64 plain and handwritten modules and all three native runtime
profiles match the terminal-alias capture, including Wago's measured
terminal schedule. The direct SIMD-free binary also matches its
archived counterpart. The three optimized ARM64 SIMD-free modules
have changed since the earlier direct SWAR sweep. The capture below
uses the rebuilt binaries.
[Current hashes and changed exports](results/code-identity-bebb9a57.json).

```sh
root=build/cohort-current-adler
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR="$root/x64"
atock -t test -- node corpora/cohort/build.mjs x64
archive=corpora/cohort/results/deployment/ryzen-5950x-d3bdde6f/x64
node corpora/cohort/compare-builds.mjs --identity "$archive/manifest.json" "$AS_SIMD_COHORT_DIR"
mkdir -p "$root/replay"
tar -xzf "$archive/x64.tar.gz" -C "$root/replay"
sh corpora/cohort/report-deployment.sh x64 build/twitter.min.json "$root/replay/results"
```

### ARM64 direct comparison at `bebb9a57`

The aligned M4 Max capture reran the full 24-program comparison.
The 1 MiB rates below are geometric means in MiB/s of input.
Optimized SWAR ran with Wasm SIMD disabled and had its own direct
pairs against both plain SIMD and the direct polyfill.

| Runtime | Plain SIMD | as-simd with SIMD | Direct polyfill | Optimized SWAR | SWAR vs plain SIMD | Native programs ≥1.5× plain |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 19,158 | 47,955 | 115 | 16,841 | 0.87× | 11/24 |
| JavaScriptCore | 18,926 | 50,996 | 139 | 17,839 | 0.95× | 11/24 |
| Wago | 13,366 | 41,255 | 95 | 11,379 | 0.85× | 22/24 |

Across those pairs the optimized SIMD-free build reached 148×,
128×, and 120× its direct polyfill control on V8, JavaScriptCore,
and Wago, respectively. At 1 MiB the SIMD-free Base64 classifier
reached 3.29× plain SIMD on V8 and 4.07× on JavaScriptCore.
Wago's SIMD-free UTF-8 code-point counter reached 2.20× plain SIMD.
The three engines completed under two exclusive batches. V8 ran
first. JavaScriptCore and Wago ran after the benchmark environment
had Bun on its executable path.
[Module hashes, raw receipts, and per-program results](results/deployment/bebb9a57/arm64).

```sh
root=build/cohort-current-adler
export AS_SIMD_COHORT_DIR="$root/arm64"
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIRECT_SWAR=1
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
atock -t test -- node corpora/cohort/build.mjs arm64
atock -t bench -d 'as-simd: ARM64 SIMD and SWAR cohort' -e 30m -- sh -eu -c '
  for engine in v8 jsc wago; do
    sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$1" "$engine" "$2"
    node corpora/cohort/report.mjs arm64 build/twitter.min.json "$1" "$engine" > "$1/$engine-summary.jsonl"
  done
' sh "$root/results" "$WAGO_RUNNER"
```

## ARM64 correctness and code identity at `0fe8c6e4`

The tuned and portable builds passed all 24 output comparisons on V8,
JavaScriptCore, and Wago. The JavaScript checks cover tails, unaligned
pointers, and overlapping spans. Wago checked 64 KiB and 1 MiB inputs.
All SIMD-free builds passed feature validation with SIMD disabled.

Every portable-profile binary and the tuned V8 native binary matched
the direct-SWAR comparison below byte for byte. The tuned JavaScriptCore
native binary changed the directly exported RAID parity body. The tuned
Wago native binary matched the later end-relative tile capture byte for
byte, including the plain and handwritten controls. Its archived 1 MiB
run reached 1.5× plain SIMD on 21 of 24 programs. PCM mix reached 1.453×,
PCM residual 1.495×, and RAID parity 1.379×. The timing receipts in this
comparison retain their original runtime revisions.
[Checked hashes and export bodies](results/code-identity-0fe8c6e4) ·
[Wago tile capture](../bitmap/results/arm64-end-tiles.tar.gz).

Use the build commands in the next section at both revisions and set
`out` to a distinct directory for each. Then compare the two directories.
The identity check validates the module hashes and lists the directly
exported bodies that changed.

```sh
node corpora/cohort/compare-builds.mjs "$before/tuned" "$after/tuned" \
  corpora/cohort/results/direct-swar-cd5c773b/arm64/tuned-manifest.json
node corpora/cohort/compare-builds.mjs "$before/portable" "$after/portable" \
  corpora/cohort/results/direct-swar-cd5c773b/arm64/default-manifest.json
```

## Direct SIMD-free comparisons at `cd5c773b`

The current ARM64 sweep compares default and runtime-tuned builds at
64 KiB and 1 MiB. The rebuild matched the archived default modules and
the archived tuned native SIMD modules byte for byte. The three tuned
SIMD-free modules changed. V8 and JavaScriptCore each run optimized SWAR
against plain SIMD, handwritten SIMD, and the direct polyfill in
separate pairs. Wago rotates all five profiles in the same rounds.

The rebuilt modules passed the 24-program output checks on V8 and
JavaScriptCore. The native and optimized SIMD-free versions also passed
overlap and trap-boundary checks. All SIMD-free modules, including the
direct polyfill, passed validation with SIMD disabled. The Wago capture
checks output bytes and return values before collecting timings.

At 1 MiB on M4 Max, rates are geometric means in MiB/s across the
24 programs. The SWAR rates use the direct paired plain-SIMD
comparison. The last column counts native as-simd programs at or
above 1.5× plain SIMD.

| Runtime | Profile | Native as-simd | Native vs plain | Native vs handwritten | Optimized SWAR | SWAR vs plain | Kernels ≥1.5× plain |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | Default | 29,629 | 1.51× | 1.15× | 11,195 | 0.58× | 11/24 |
| JavaScriptCore | Default | 28,731 | 1.54× | 1.05× | 11,439 | 0.62× | 10/24 |
| Wago | Default | 28,105 | 2.16× | 1.08× | 8,859 | 0.68× | 12/24 |
| V8 | Tuned | 48,623 | 2.52× | 1.93× | 15,444 | 0.79× | 11/24 |
| JavaScriptCore | Tuned | 48,500 | 2.66× | 1.79× | 14,412 | 0.89× | 11/24 |
| Wago | Tuned | 37,211 | 2.87× | 1.43× | 10,728 | 0.83× | 22/24 |

Tuned native SIMD met or exceeded handwritten SIMD on 24 programs
on V8, 20 on JavaScriptCore, and 24 on Wago at 1 MiB. The count
reaching 1.30× plain SIMD was 11, 11, and 24, respectively.
The remaining native gaps include PCM magnitude and thresholding
on V8, bitmap difference and vector bias on JavaScriptCore, and
RAID parity and PCM mix below 1.5× on Wago.

Tuned SWAR was 123–138× faster than the direct SIMD-free polyfill
at 1 MiB. In direct comparisons with plain SIMD, Base64
classification reached 3.31× on V8 and 4.07× on JavaScriptCore.
UTF-8 code-point counting reached 2.15× on Wago. The host was on
AC power with background virtualization, compilation, and desktop
activity. The batch ran for about nine minutes.
[Manifests, per-program rates, and raw samples](results/direct-swar-cd5c773b/arm64).

The AMD64-target modules also passed the output, overlap, and trap
checks on Apple Silicon. The plain, handwritten, and three tuned native
SIMD modules matched the previously measured Ryzen modules byte for
byte. The AMD64 SIMD-free modules passed the feature validator and
output checks. No fresh AMD64 timing was collected.
[Current AMD64 manifest](results/direct-swar-cd5c773b/arm64/x64-manifest.json) ·
[Ryzen V8 and JavaScriptCore](results/deployment/a4da7f94/x64) ·
[Ryzen Wago](results/deployment/ryzen-wago-current/x64).

Replay the archived ARM64 comparison without taking new measurements.
The verifier checks the saved default and tuned manifests and recomputes
all 12 runtime, profile, and size summaries, including the direct SWAR
pairs with plain SIMD and handwritten SIMD.

```sh
node corpora/cohort/verify-current.mjs --direct build/twitter.min.json
```

With prebuilt modules, pass their parent as the final argument. The
verifier looks for `<root>/<full-revision>/arm64/portable` and
`<root>/<full-revision>/arm64/tuned`.

The application corpus rebuilt at `937d3c1b` with the same Wasm hashes
as the archived `cd5c773b` comparison. This includes ARM64 portable and
engine-tuned native and SIMD-free builds, AMD64 engine-tuned modules,
and the plain SIMD, handwritten, and direct polyfill controls. The new
builds passed the output oracle on V8 and JavaScriptCore. Wago checked
both ARM64 profiles at 64 KiB and 1 MiB, and the rebuilt ARM64 modules
replayed all 12 archived timing summaries exactly. The AMD64 timings
still come from the original Ryzen capture.

```sh
npm run build:transform
out=build/cohort-qual-cd5c773b
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIRECT_SWAR=1
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
AS_SIMD_COHORT_DIR="$out/tuned" node corpora/cohort/build.mjs arm64
AS_SIMD_COHORT_DIR="$out/portable" AS_SIMD_COHORT_PORTABLE=1 node corpora/cohort/build.mjs arm64
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d 'as-simd: direct ARM64 SWAR cohort' -e 10m -- sh -eu -c '
  out=$1
  for config in portable tuned; do
    export AS_SIMD_COHORT_DIR="$out/$config"
    export AS_SIMD_COHORT_PORTABLE=0
    if [ "$config" = portable ]; then AS_SIMD_COHORT_PORTABLE=1; fi
    for engine in v8 jsc wago; do
      sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$out/results/$config" "$engine" "$out/wago-build/wago"
    done
  done
' sh "$out"
for config in portable tuned; do
  export AS_SIMD_COHORT_DIR="$out/$config"
  export AS_SIMD_COHORT_PORTABLE=0
  if [ "$config" = portable ]; then AS_SIMD_COHORT_PORTABLE=1; fi
  for engine in v8 jsc wago; do
    node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out/results/$config" "$engine"
  done
done
```

## Guarded SWAR loops for unary maps on ARM64

The transform recognizes plain AssemblyScript SIMD magnitude,
constant unsigned saturating arithmetic, and constant integer
comparisons over a single input stream. With SIMD disabled, the
ARM64 speed profiles check the spans once and process four vectors
per iteration using 64-bit GP operations. The original loop handles
the tail, unsafe overlap, and spans that could trap. The full cohort
checks verified overlapping buffers, unaligned pointers, and writes
before traps. Only the three named function bodies changed.

At 1 MiB on M4 Max, throughput is input MiB/s. Multipliers compare
with the previous SIMD-free lowering in the same build. The source
uses its original vector builtins.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM magnitude | 26,479 (1.21×) | 28,398 (1.29×) | 15,699 (1.15×) |
| Luma brightness | 21,626 (1.50×) | 22,454 (1.50×) | 12,598 (1.09×) |
| Image threshold | 24,509 (1.19×) | 26,312 (1.38×) | 17,553 (1.21×) |

The three kernels improved at 64 KiB as well. Across all 24 programs
at 1 MiB, the geometric mean moved 3.1% on V8, 3.1% on JavaScriptCore,
and 4.4% on Wago. The 21 control kernels' geometric mean ranged
from 0.99× to 1.03×. Against plain SIMD in the same capture, the three
kernels reached 39–67% of its throughput at 1 MiB. The host was on AC
power with background VM, Docker, and indexing activity.
[Raw samples, summaries, and host snapshot](results/arm64-word-unary-stream.tar.gz).

```sh
npm run build:transform
root=build/word-unary-stream
sh corpora/cohort/word-unary.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: guarded unary SWAR cohort' -e 10m -- \
  sh corpora/cohort/word-unary.sh arm64 measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
```

Set `AS_SIMD_WORD_UNARY_STREAM=0` to compile without the rule or
use `2`, `4`, or `8` to select an explicit group width.

The ARM64 V8 and JavaScriptCore profiles also group the SIMD-free
32-bit byte swap in eight-vector tiles. At 1 MiB, it reached
**20,190 MiB/s on V8** and **22,127 MiB/s on JavaScriptCore**, or
**1.39×** and **1.34×** the previous SIMD-free profiles.
[Byte reversal samples and checks](../byte-permutations#grouped-byte-reversal-without-wasm-simd).

The same stream helpers handle indexed `for` loops in the ARM64
SIMD-free profiles. [Indexed sources, tests, and rates](../word-indexed).

### Floating-point maps with guarded scalar memory

The SIMD-free ARM64 profiles also lower FP32 and FP64 maps that use
one vector load and a short chain of adds, subtracts, multiplies, or
divides with literal broadcasts. The fast loop checks the full spans
once and processes four vectors per iteration. The ordered tail reads
a full vector before touching its output, and stores the last lane
first to preserve writes before traps. Tests cover signed zeros, NaNs,
subnormals, and a product that must round before its following
addition.

V8 and JavaScriptCore use typed scalar loads and stores. Wago uses
two packed 64-bit loads and stores per FP32 vector and performs the
arithmetic in scalar FP lanes. FP64 uses typed memory. The standard
SIMD input source is identical across the builds.

At 1 MiB on M4 Max, input rates are MiB/s and multipliers compare
with the previous SIMD-free transform. These rows use each
runtime's selected default.

| Kernel | V8 typed | JavaScriptCore typed | Wago paired |
| --- | ---: | ---: | ---: |
| Vector gain | 24,118 (1.46×) | 24,437 (1.30×) | 14,114 (1.21×) |
| Vector bias | 24,316 (1.44×) | 24,431 (1.29×) | 13,166 (1.21×) |

At 64 KiB the selected schedules gained 21–50%. Wago's typed
loads and stores gained 2–4%, and the paired option was slower
than typed memory on both JS engines at 1 MiB. The V8 TurboFan
listing has eight GP/FP register-transfer sites per function in
the previous lowering and zero in the typed build. These are
static instruction counts, and the loop bodies have different
unroll factors. The selected SIMD-free paths reached 42–52% of
plain SIMD at 1 MiB in those captures. Both captures checked all
24 programs on AC power with a background VM.
[Raw samples, verified summaries, host snapshots, and code generation counts](results/arm64-word-float-stream.tar.gz).

```sh
npm run build:transform
wago=build/word-unary-stream/wago-build/wago
sh corpora/json-as/digit-runs/build-wago.sh build/word-unary-stream/wago-build
export AS_SIMD_UNARY_KIND=float
for mode in direct words; do
  root=build/word-float-stream
  if [ "$mode" = words ]; then root=build/word-float-pairs; fi
  AS_SIMD_UNARY_MODULES="$root" AS_SIMD_WORD_FLOAT_STREAM_MEMORY="$mode" \
    sh corpora/cohort/word-unary.sh arm64 build
done
atock -t bench -d 'as-simd: scalar FP stream schedules' -e 10m -- sh -eu -c '
  for root in build/word-float-stream build/word-float-pairs; do
    export AS_SIMD_UNARY_MODULES="$root" AS_SIMD_BUFFER_PHASE=0
    sh corpora/cohort/word-unary.sh arm64 measure build/twitter.min.json "$1"
    node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results/arm64"
  done
' sh "$wago"
```

Set `AS_SIMD_WORD_FLOAT_STREAM=0` to disable the floating-point
rule. Use `AS_SIMD_WORD_FLOAT_STREAM_MEMORY=direct` or `words` to
override the FP32 memory schedule.

### AMD64 scalar FP and packed unary maps

The [AMD64 source](amd64-streams.ts) reuses gain, bias, brightness, magnitude,
and thresholding from the application cohort. It adds two-input FP32
difference and a mixer whose multiply rounds before its subsequent add.
The staged schedule uses typed scalar memory and retires each 16-byte
result before starting the next one. The packed variant loads and stores
adjacent FP32 lanes in a 64-bit word and performs arithmetic in scalar
FP registers. The benchmark covers both buffer placements and compares both
with stock SIMD and the previous SIMD-free path.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/cohort/amd64-streams.sh build
atock -t bench -d 'as-simd: AMD64 scalar FP and packed unary streams' -e 5m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="build/amd64-streams/phase-$phase" \
      sh corpora/cohort/amd64-streams.sh measure
  done
'
node corpora/cohort/report-amd64-streams.mjs build/amd64-streams/phase-0
node corpora/cohort/report-amd64-streams.mjs build/amd64-streams/phase-1 build/amd64-streams 1
```

The build produces a Linux AMD64 Wago runner. When assembling the modules on
the Mac, stage `build/amd64-streams` and the runner scripts on the AMD64 host
before measuring.

The Ryzen 5950X speed profiles use four staged vectors for eligible FP32
gain, bias, difference, and multiply-then-add maps with SIMD disabled.
`sh corpora/cohort/amd64-streams.sh verify` checks that the four selected
function bodies exactly match the measured build. Set
`AS_SIMD_WORD_FLOAT_STREAM=0` and `AS_SIMD_WORD_FLOAT_BINARY_STREAM=0`
to restore the prior lowering.

At 1 MiB, each cell reports input MiB/s against stock SIMD and the
speedup measured in the separate pair against the prior SIMD-free transform.
The ranges cover aligned and one-byte-offset buffers.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| FP32 difference | 11,970–13,184 (2.23–2.39×) | 12,464–13,335 (1.83–1.97×) | 8,934–9,194 (2.39–2.44×) |
| FP32 mixer | 11,808–13,213 (154–193×) | 12,460–13,084 (124–188×) | 6,578–7,691 (124–205×) |
| Gain | 15,328–16,656 (2.37–2.48×) | 16,079–16,900 (1.65–1.77×) | 14,128–14,314 (2.61–2.68×) |
| Bias | 15,539–16,657 (2.38–2.50×) | 16,119–16,701 (1.69–1.76×) | 14,193–14,368 (2.60–2.65×) |

The mixer gains come from removing allocations for the named intermediate
vector. Against stock SIMD, these four kernels reached 0.52–0.75× on V8,
0.52–0.59× on JavaScriptCore, and 0.68–1.36× on Wago. The integer unary
schedules remain experimental.
[Exact modules, paired samples, and reports](results/amd64-streams-capture.tar.gz).

The full 24-program output oracle passed on both targets. Against
`da385ac5`, all nine ARM64 modules and all six AMD64 native, handwritten,
and direct-polyfill profiles were byte-identical. The three optimized
AMD64 SWAR modules changed only the exported gain and bias bodies.

## Rebuild and replay at `8dbaed9b`

The five portable ARM64 modules reproduced the archived binaries byte
for byte. The tuned native ARM64 and x64 modules also matched their
respective measured archives, including the plain and handwritten
SIMD controls. Replaying the raw samples with the rebuilt modules gave
the same per-kernel rates. The tuned ARM64 SIMD-free modules have
different hashes, so they received a [separate timing capture](#arm64-simd-free-refresh).
All 24 programs
agreed across block tails, unaligned pointers and overlapping spans
on V8 and JavaScriptCore. Wago matched reference results at 64 KiB and
1 MiB. The x64 configurations were built and checked on Apple Silicon.
Their timing samples came from the original Ryzen capture.
[Portable ARM64](results/default/arm64) ·
[Tuned ARM64](results/qualification/c8e5f6a8/arm64) ·
[Tuned x64 V8 and JavaScriptCore](results/deployment/a4da7f94/x64) ·
[Tuned x64 Wago](results/deployment/ryzen-wago-current/x64)

Tuned native SIMD rates at 1 MiB are geometric means over the 24
programs. The last two columns give counts of individual kernels.

| Host | Engine | as-simd MiB/s | vs. plain SIMD | vs. handwritten SIMD | ≥1.5× plain | ≥ handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 47,324 | 2.52× | 1.89× | 11 | 24 |
| M4 Max | JavaScriptCore | 49,433 | 2.66× | 1.77× | 11 | 19 |
| M4 Max | Wago | 36,175 | 2.82× | 1.43× | 22 | 24 |
| Ryzen 7 7800X3D | V8 | 40,441 | 1.98× | 1.61× | 15 | 22 |
| Ryzen 7 7800X3D | JavaScriptCore | 41,021 | 2.02× | 1.16× | 14 | 18 |
| Ryzen 7 7800X3D | Wago | 31,042 | 2.03× | 1.15× | 23 | 22 |

Rebuild the three configurations and compare the module hashes against
the corresponding `manifest.json` in the archives above.

```sh
root=build/cohort-8dbaed9b
AS_SIMD_COHORT_DIR="$root/arm64/portable" AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_PORTABLE=1 \
  node corpora/cohort/build.mjs arm64
for arch in arm64 x64; do
  AS_SIMD_COHORT_DIR="$root/$arch/tuned" AS_SIMD_COHORT_SWAR=1 node corpora/cohort/build.mjs "$arch"
done
```

### ARM64 SIMD-free refresh

The full cohort at `8dbaed9b` ran on M4 Max at 64 KiB and 1 MiB.
Each run processed 4 MiB per round in both module orders. The
SIMD-free builds passed validation with the Wasm SIMD features
disabled. The host was on AC power with an active virtual machine
and desktop activity. [Module hashes, per-kernel rates, and raw samples](results/swar-refresh/arm64).

Rates are geometric means in MiB/s over 24 programs at 1 MiB.
JavaScript measured the SIMD-free pair independently from the native
SIMD comparison. Wago rotated all five builds in the same rounds.

| Runtime | Plain SIMD | Direct polyfill | Optimized SWAR | SIMD-enabled as-simd | SWAR vs. direct polyfill |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 19,297 | 113 | 15,114 | 48,102 | 134.15× |
| JavaScriptCore | 18,519 | 137 | 16,216 | 48,791 | 118.67× |
| Wago | 12,981 | 93 | 10,610 | 36,640 | 113.68× |

The same 11 classification and counting kernels exceeded plain SIMD
throughput on each engine at both sizes. On JavaScriptCore, Base64
classification reached 12,952 MiB/s with SWAR and 3,219 with plain
SIMD. On Wago, UTF-8 code-point counting reached 22,480 MiB/s with SWAR
and 11,159 with plain SIMD. PCM mixing and horizontal morphology were
the largest SIMD-free gaps on all three engines.

Build the tuned ARM64 modules as shown above. Then run the capture and
report with the same environment. Set `AS_SIMD_COHORT_SWAR_ONLY=1`
for both commands when timing only the two SIMD-free builds. Use a
separate results directory for that capture. The SWAR-only report
checks the same input and module hashes and keeps the paired polyfill
comparison. Its rates reproduce the corresponding pairs in this archive.

```sh
root=build/cohort-8dbaed9b
out="$root/results"
runner="$root/wago/wago"
export AS_SIMD_COHORT_DIR="$root/arm64/tuned" AS_SIMD_COHORT_SWAR=1
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago"
atock -t bench -d 'as-simd: ARM64 SWAR cohort' -e 5m -- sh -ec '
  for engine in v8 jsc wago; do
    sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$1" "$engine" "$2"
  done
' sh "$out" "$runner"
for engine in v8 jsc wago; do
  node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out" "$engine"
done
```

## Default transform on M4 Max

`AS_SIMD_COHORT_PORTABLE=1` tests the default a consumer gets by adding
`--transform ./transform` to an ordinary AssemblyScript build. The
harness strips `AS_SIMD_TARGET`, `AS_SIMD_ENGINE`, and other optimizer
environment overrides before invoking the compiler. All three runtimes
use the same SIMD binary and the same optimized SIMD-free binary.
The direct polyfill control compiles that same source with SIMD disabled
and `AS_SIMD_OPTIMIZE=0`.

All five builds agreed on the 24 programs with unaligned spans, tails,
and overlaps. The default native and SIMD-free optimizers matched the
native baseline on the span-boundary tests, including traps and preceding
stores. The direct polyfill allocates temporary vector objects in some
loops. Its measurements use allocated buffers, as they do for the other
profiles. For example, `pcmMix` can update allocator metadata at the end
of linear memory in the direct polyfill.

The capture uses the [pinned Twitter fixture](../README.md#build-the-24-standalone-programs)
with 64-byte-aligned buffers and both execution orders. V8 and
JavaScriptCore use 8 MiB per round. Wago uses 4 MiB per round.
The machine was on AC power with a VM and background indexing and media
analysis. Small differences near parity can be sensitive to this load.

Rates are geometric means across all 24 programs in MiB/s. Counts in the
last two columns refer to the SIMD-enabled transform.

| Runtime | Input | Plain SIMD | Handwritten SIMD | Default SIMD | Direct polyfill | Optimized SWAR | ≥1.5× plain | ≥ handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 19,874 | 27,765 | 33,527 | 110 | 11,246 | 11/24 | 22/24 |
| V8 | 1 MiB | 19,121 | 25,356 | 28,833 | 113 | 11,185 | 11/24 | 21/24 |
| JavaScriptCore | 64 KiB | 19,443 | 36,411 | 35,484 | 122 | 11,403 | 17/24 | 11/24 |
| JavaScriptCore | 1 MiB | 18,660 | 27,667 | 28,708 | 137 | 11,554 | 10/24 | 5/24 |
| Wago | 64 KiB | 12,620 | 24,492 | 25,816 | 93 | 8,548 | 11/24 | 10/24 |
| Wago | 1 MiB | 13,283 | 26,486 | 28,397 | 94 | 8,915 | 11/24 | 14/24 |

At 1 MiB, default SIMD reached 1.51× plain SIMD on V8, 1.54× on
JavaScriptCore, and 2.14× on Wago. The corresponding paired ratios
against handwritten SIMD were 1.15×, 1.03×, and 1.07×. On V8, seven
single-input buffer operations averaged 0.89× plain SIMD across the
two execution orders. The ARM64 V8 profile already uses an
[adaptive loop width](#m4-max-v8-buffer-loops) for these operations.
On JavaScriptCore and Wago, the largest shortfalls against hand at
64 KiB occurred in PCM, byte maps, and horizontal morphology.

The optimized SIMD-free hex counter reached 10,481 MiB/s on V8
and 12,885 MiB/s on JavaScriptCore at 1 MiB. The plain SIMD rates
were 4,743 and 4,295 MiB/s respectively. The JavaScript rates
come from separate pairs. Wago's five profiles ran in the same
rounds, and its optimized SWAR hex counter reached 1.39× plain SIMD.
[Raw samples, manifests, host snapshots, and per-program rates](results/default/arm64).

The archive records AssemblyScript 0.28.20 and source revision
`6e6346b0`. Rebuilding with the `x64` cohort label and conflicting
target, engine, and optimizer environment settings produced the exact
same five modules. Those modules were checked on Apple Silicon. The
timing results in this section are from the M4 Max.

```sh
export AS_SIMD_COHORT_PORTABLE=1 AS_SIMD_COHORT_SWAR=1 AS_SIMD_BUFFER_PHASE=0
export AS_SIMD_COHORT_DIR=build/default-cohort/arm64
out=build/default-cohort/results
payload=build/twitter.min.json
runner=build/default-cohort/wago/wago
npm run build:transform
node corpora/cohort/build.mjs arm64
node corpora/stream-order/traps.mjs --large-groups \
  "$AS_SIMD_COHORT_DIR/plain.wasm" "$AS_SIMD_COHORT_DIR/portable.wasm" \
  "$AS_SIMD_COHORT_DIR/swar-portable.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$AS_SIMD_COHORT_DIR/swar-portable.wasm"
sh corpora/json-as/digit-runs/build-wago.sh build/default-cohort/wago
atock -t bench -d 'as-simd: default cohort' -e 8m -- sh -ec '
  for engine in v8 jsc wago; do
    bytes=8388608
    if [ "$engine" = wago ]; then bytes=4194304; fi
    AS_SIMD_COHORT_ROUND_BYTES=$bytes sh corpora/cohort/measure.sh arm64 "$1" "$2" "$engine" "$3"
  done
' sh "$payload" "$out" "$runner"
for engine in v8 jsc wago; do
  bytes=8388608
  if [ "$engine" = wago ]; then bytes=4194304; fi
  AS_SIMD_COHORT_ROUND_BYTES=$bytes node corpora/cohort/report.mjs arm64 "$payload" "$out" "$engine"
done
```

### Size-gated single-input loops

The default transform uses four-vector groups for seven light single-input
maps. We compared it with two portable schedules that keep those groups up
to 256 KiB and switch to one vector per iteration for larger buffers. The
first uses the original count-controlled loop for large buffers. The
second branches on the destination end pointer while advancing the source
and destination independently. Both keep load and store order and change
only the seven intended exports.

The ratios below are geometric means against the unchanged default across
the seven maps in both execution orders. V8 and JavaScriptCore use 16 MiB
per round and Wago uses 32 MiB. The M4 Max was on AC power with a VM and
Spotlight indexing active.

| Large-buffer schedule | Input | V8 | JavaScriptCore | Wago |
| --- | --- | ---: | ---: | ---: |
| Count-controlled | 64 KiB | 0.990× | 0.985× | 0.998× |
| Destination end pointer | 64 KiB | 1.043× | 1.000× | 0.971× |
| Count-controlled | 256 KiB | 1.002× | 0.996× | 1.001× |
| Destination end pointer | 256 KiB | 0.997× | 1.001× | 1.002× |
| Count-controlled | 512 KiB | 1.105× | 0.979× | 0.736× |
| Destination end pointer | 512 KiB | 1.101× | 1.000× | 0.756× |
| Count-controlled | 1 MiB | 1.116× | 0.993× | 0.731× |
| Destination end pointer | 1 MiB | 1.116× | 0.995× | 0.752× |

At 1 MiB on Wago, four-vector groups reached 36,399 MiB/s, close to
handwritten SIMD at 36,090 MiB/s. Both single-vector schedules fell back
to roughly the plain SIMD rate of 26,671 MiB/s. This happened in both
execution orders. V8's gain was similar with either backedge, so the
result supports the size-based choice already used by the ARM64 V8
profile. The portable default keeps four-vector groups.
[Module digests, paired samples, and per-program rates](results/portable-unary).

Replay the archive from the current checkout:

```sh
archive=corpora/cohort/results/portable-unary
node corpora/cohort/report-portable-unary.mjs build/twitter.min.json "$archive" "$archive"
```

The experimental implementation and its build script are in `fb212a31`.
Rebuild there with AssemblyScript 0.28.20 and the pinned Twitter fixture.
The build checks tails, unaligned and overlapping spans, exact boundary
and trapping accesses around the 256 KiB cutoff, and the two large
iteration counts that exercise the wrapping-cursor guard.

```sh
git worktree add --detach ../as-simd-portable-unary fb212a31
cd ../as-simd-portable-unary
npm install --no-save --package-lock=false assemblyscript@0.28.20 typescript@5.9.3
npm run build:transform
payload=../as-simd/build/twitter.min.json
sh corpora/cohort/portable-unary.sh build "$payload"
atock -t bench -d 'as-simd: portable unary schedules' -e 3m -- \
  sh corpora/cohort/portable-unary.sh measure "$payload"
```

## Engine and architecture profiles

The 24 programs rebuilt at `3e4f1346` match every timed native module
byte for byte, including plain and handwritten SIMD. The M4 capture
covers all three runtimes. The Ryzen JavaScript capture uses the
`a4da7f94` manifest, and the later Wago capture uses the same plain,
handwritten, and Wago module hashes.
[M4 manifest](results/shipping/arm64/manifest.json),
[Ryzen JavaScript manifest](results/deployment/a4da7f94/x64/manifest.json),
[Ryzen Wago manifest](results/deployment/ryzen-wago-current/x64/manifest.json).

## M4 Max results

### Qualification at `c8e5f6a8`

All nine profiles rebuilt from this revision passed the 24-program
output comparison. The native optimizer profiles also passed the
overlap and trap suite. Plain SIMD, handwritten SIMD, the V8 and
JavaScriptCore SIMD profiles, and the direct polyfill reproduced the
`7df9c680` modules byte for byte. The V8 and JavaScriptCore native
comparisons therefore reuse those receipts. The changed Wago SIMD
and optimized SWAR profiles were recaptured on M4 Max.

V8 and JavaScriptCore use 32 MiB per native round from the earlier
capture and 4 MiB per SIMD-free round from the new one. Wago measures
all five profiles together at 4 MiB per round. The reporter checks
the byte counts and all Wasm hashes for each pair. All results below
use buffers aligned to 64 bytes.

Rates are geometric means in MiB/s of input across all 24 programs.
The last two columns count kernels in the SIMD-enabled profile.

| Runtime | Input | Plain SIMD | Handwritten SIMD | as-simd with SIMD | Direct polyfill | Optimized SWAR | ≥1.5× plain | ≥ handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,039 | 27,448 | 54,161 | 109 | 14,934 | 11/24 | 22/24 |
| V8 | 1 MiB | 18,792 | 25,399 | 47,324 | 112 | 15,353 | 11/24 | 24/24 |
| JavaScriptCore | 64 KiB | 19,517 | 35,888 | 63,723 | 131 | 15,873 | 19/24 | 14/24 |
| JavaScriptCore | 1 MiB | 18,609 | 27,446 | 49,433 | 137 | 15,541 | 11/24 | 19/24 |
| Wago | 64 KiB | 12,475 | 24,052 | 33,285 | 92 | 10,136 | 18/24 | 24/24 |
| Wago | 1 MiB | 12,834 | 25,279 | 36,175 | 90 | 10,236 | 22/24 | 24/24 |

Wago reached at least 1.30× plain SIMD on all 24 programs at both
sizes. At 1 MiB the weakest Wago SIMD case was RAID parity at
1.37× plain SIMD. V8's luma blend reached 0.93× plain SIMD, and
JavaScriptCore's PCM residual reached 0.99×. The JavaScript profiles
each reached 1.30× on 11 programs at 1 MiB.

At that size, optimized SWAR beat plain SIMD on 11 programs on
each engine. Base64 alphabet counting ran at 11,068 MiB/s with SWAR
and 3,538 MiB/s with plain SIMD on V8. The same comparison on
JavaScriptCore was 11,626 versus 3,214 MiB/s. Wago's UTF-8
code-point counter reached 22,844 versus 11,262 MiB/s.

The fresh batch ran on AC with a VM, Docker, and Spotlight active.
The archive contains both host snapshots and both execution orders.
The AMD64-target Wasm builds also passed output and trap checks on
Apple Silicon. Timing for those builds still requires an AMD64 host.
[ARM64 samples and manifest](results/qualification/c8e5f6a8/arm64),
[AMD64-target build manifest](results/qualification/c8e5f6a8/x64/manifest.json).

At `46caa32c`, rebuilding the nine profiles for each target with
`AS_SIMD_COHORT_SWAR=1 node corpora/cohort/build.mjs <target>`
reproduced both manifests' module SHA-256 values. Both target builds
passed the full output comparison and the native overlap and trap
suite on Apple Silicon. The same rebuild reproduced the five native
modules in both Ryzen deployment manifests. Replaying the ARM64
and Ryzen receipts against the current modules reproduced every
per-program throughput and all twelve summaries, using the original
timing samples.

The same rebuild at `704594e6` reproduced all nine Wasm hashes for both
targets. The native overlap and trap checks passed and all twelve
summaries replayed from the saved samples. See the historical captures
above for host conditions and runtime versions.

To refresh just the changed profiles after rebuilding, initialize a
results directory with the earlier V8 and JavaScriptCore `plain`,
`hand`, and `polyfill` receipts. The hashes in those files must
match the rebuilt modules. Measure the three new sets in one batch:

```sh
export AS_SIMD_COHORT_SWAR=1 AS_SIMD_BUFFER_PHASE=0
export AS_SIMD_COHORT_DIR=build/current-cohort/arm64
node corpora/cohort/build.mjs arm64
out=build/current-cohort/results-arm64
prior=corpora/cohort/results/settled-maps/arm64/phase-0
mkdir -p "$out"
for engine in v8 jsc; do
  for pair in plain hand polyfill; do
    cp "$prior/$engine-$pair-"*.jsonl.gz "$out/"
  done
done
atock -t bench -d 'as-simd: changed ARM64 cohort profiles' -e 6m -- sh -ec '
  for engine in v8 jsc; do
    AS_SIMD_COHORT_SWAR_ONLY=1 AS_SIMD_COHORT_SWAR_ROUND_BYTES=4194304 \
      sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$1" "$engine" "$2"
  done
  AS_SIMD_COHORT_ROUND_BYTES=4194304 sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$1" wago "$2"
' sh "$out" "$WAGO_STREAM_RUNNER"
for engine in v8 jsc; do
  AS_SIMD_COHORT_SWAR_ROUND_BYTES=4194304 node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out" "$engine"
done
AS_SIMD_COHORT_ROUND_BYTES=4194304 node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out" wago
```

### Settled-map revision

The comparisons at `7df9c680` cover all 24 programs at phase zero.
These are geometric means in input MiB/s. Each speedup comes from its
own paired samples in both module orders.

| Runtime | Input | Plain SIMD | Handwritten SIMD | as-simd with SIMD | Direct polyfill | Optimized SWAR |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,039 | 27,448 | 54,161 | 109 | 12,471 |
| V8 | 1 MiB | 18,792 | 25,399 | 47,324 | 112 | 12,737 |
| JavaScriptCore | 64 KiB | 19,517 | 35,888 | 63,723 | 131 | 13,807 |
| JavaScriptCore | 1 MiB | 18,609 | 27,446 | 49,433 | 137 | 14,214 |
| Wago | 64 KiB | 12,701 | 24,531 | 34,095 | 92 | 9,135 |
| Wago | 1 MiB | 13,196 | 26,487 | 37,987 | 93 | 9,453 |

On V8, the SIMD profile reached 2.70× plain SIMD and 1.98× handwritten SIMD
at 64 KiB, and 2.52× plain SIMD and 1.89× handwritten SIMD at 1 MiB.
Eleven programs reached 1.5× plain SIMD at each size. The optimizer
matched or exceeded handwritten SIMD on 22 programs at 64 KiB and
all 24 at 1 MiB. Luma blend reached 0.93× plain SIMD at 1 MiB.
Optimized SWAR reached 115.47× the direct polyfill at 64 KiB and
113.69× at 1 MiB.

On JavaScriptCore, the SIMD profile reached 3.26× plain SIMD and 1.78×
handwritten SIMD at 64 KiB, and 2.66× plain SIMD and 1.77× handwritten
SIMD at 1 MiB. Nineteen programs reached 1.5× plain SIMD at 64 KiB and
eleven reached it at 1 MiB. Fourteen matched or exceeded handwritten
SIMD at 64 KiB, and 19 did at 1 MiB. The remaining five at 1 MiB were
within 1.1% of handwritten code. Optimized SWAR reached 105.36× the
direct polyfill at 64 KiB and 103.22× at 1 MiB.

On Wago, the SIMD profile reached 2.68× plain SIMD and 1.39× handwritten
SIMD at 64 KiB, and 2.88× plain SIMD and 1.43× handwritten SIMD at 1 MiB.
All 24 programs exceeded plain SIMD by at least 30% and matched or exceeded
handwritten SIMD at both sizes. Eighteen reached 1.5× plain SIMD at 64 KiB,
and 23 did at 1 MiB. RAID parity reached 1.32× plain SIMD and 1.13×
handwritten SIMD at 1 MiB. Optimized SWAR reached 99.38× the direct polyfill
at 64 KiB and 101.57× at 1 MiB. The M4 Max ran on battery with the VM active.
[Manifest, raw samples and per-program rates](results/settled-maps/arm64/phase-0).

At phase one, the V8 SIMD profile reached 2.48× plain SIMD at both
buffer sizes. It matched or exceeded handwritten SIMD on 21 of 24
programs at 64 KiB and 23 at 1 MiB. JavaScriptCore reached 3.01×
plain SIMD at 64 KiB and matched or exceeded handwritten SIMD on
21 programs. Thirteen programs reached 1.5× plain SIMD. At 1 MiB it
reached 2.66× plain SIMD and matched or exceeded handwritten SIMD
on 23 programs.
At 64 KiB, Wago reached 2.65× plain SIMD and matched or exceeded
handwritten SIMD on all 24 programs. Seventeen programs reached
1.5× plain SIMD at both sizes. At 1 MiB, Wago reached 2.80× plain
SIMD and again matched or exceeded handwritten SIMD in all 24.

| Runtime | Input | Plain SIMD | Handwritten SIMD | as-simd with SIMD | Direct polyfill | Optimized SWAR |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 19,790 | 24,970 | 48,985 | 109 | 11,936 |
| V8 | 1 MiB | 18,866 | 22,660 | 46,724 | 114 | 12,409 |
| JavaScriptCore | 64 KiB | 18,370 | 29,434 | 55,366 | 131 | 12,136 |
| JavaScriptCore | 1 MiB | 17,764 | 26,031 | 47,271 | 136 | 13,428 |
| Wago | 64 KiB | 12,633 | 24,368 | 33,494 | 92 | 8,049 |
| Wago | 1 MiB | 13,256 | 26,393 | 37,162 | 93 | 9,264 |

[Phase-one samples and per-program rates](results/settled-maps/arm64/phase-1).

### Equal-input shortcut

The ARM64 V8 and JavaScriptCore defaults now recognize equal input
pointers in several binary maps. The complete disjoint-buffer sweep
below uses the new defaults. Comparing Wasm function bodies against
the previous transform showed changes only in PCM residual, bitmap
difference, and luma blend. The Wago default Wasm still matches the
archived build byte for byte. [Equal-input measurements and method](../bulk-memory#equal-inputs-in-binary-simd-maps).

| Runtime | Input | Geomean vs plain SIMD | Geomean vs handwritten SIMD | At least 1.5× plain |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 2.72× | 1.98× | 11 of 24 |
| V8 | 1 MiB | 2.50× | 1.90× | 11 of 24 |
| JavaScriptCore | 64 KiB | 3.26× | 1.78× | 19 of 24 |
| JavaScriptCore | 1 MiB | 2.63× | 1.77× | 11 of 24 |

The buffers start at phase 0. As in the prior cohort, the JavaScript
rates against plain and handwritten SIMD come from separate pairs.
[Fresh disjoint-buffer rates and samples](results/equal-input-default/arm64).

After building the ARM64 defaults, pass the new receipt directory to
`report.mjs` with `AS_SIMD_BUFFER_PHASE=0` and engine `v8` or `jsc`.

### Archived matched-buffer capture

The matched-buffer capture at `caf76e19` uses the shipping transform
with the later alignment and parity changes. At 1 MiB the geometric
means across all 24 programs were:

| Runtime | Phase | Plain SIMD | Handwritten SIMD | as-simd | vs. plain | At least 1.5× plain | At or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 19,284 | 25,586 | 48,314 | 2.51× | 11/24 | 24/24 |
| V8 | 1 | 18,742 | 23,080 | 47,336 | 2.53× | 11/24 | 24/24 |
| JavaScriptCore | 0 | 18,713 | 27,879 | 49,291 | 2.63× | 11/24 | 17/24 |
| JavaScriptCore | 1 | 18,063 | 26,440 | 47,854 | 2.65× | 11/24 | 22/24 |
| Wago | 0 | 13,647 | 27,770 | 40,187 | 2.94× | 23/24 | 24/24 |
| Wago | 1 | 13,674 | 27,882 | 39,365 | 2.88× | 19/24 | 24/24 |

Rates are MiB/s of input. At 64 KiB the aggregate speedups versus
plain SIMD ranged from 2.46× to 3.26×. The same eleven byte scanners
accounted for the 1 MiB JavaScript results that reached 1.5×. In
Wago, disjoint RAID parity reached 1.38× at phase 0 and 1.28× at
phase 1. The separate [exact-alias parity capture](../bitmap#exact-aliases-in-three-input-xor)
uses a different buffer layout.

All 24 programs agreed on output bytes across the build checks.
The SIMD-enabled profiles also passed the preceding-write and trap
checks. The M4 ran on AC power with an active background VM.
[Both sizes, per-kernel results, and module manifest](results/shipping/arm64).

### Earlier M4 Max results

Throughput is the geometric mean of the 24 individual rates, in MiB/s. The
64 KiB and 1 MiB sizes refer to the input span for each call. The JavaScript
runs used Node 26.4.0 and Bun 1.4.0 with the host on AC power and background
VM activity. The raw receipts include a process snapshot for each run.

| Engine | Input | Plain SIMD | Handwritten | as-simd | At least 1.5× plain |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,180 | 27,369 | 53,425 | 11 of 24 |
| V8 | 1 MiB | 19,300 | 25,229 | 45,809 | 11 of 24 |
| JavaScriptCore | 64 KiB | 18,678 | 34,057 | 61,205 | 20 of 24 |
| JavaScriptCore | 1 MiB | 17,900 | 27,308 | 46,722 | 11 of 24 |
| Wago | 64 KiB | 12,363 | 24,021 | 32,901 | 13 of 24 |
| Wago | 1 MiB | 13,431 | 27,329 | 38,920 | 23 of 24 |

[V8 rates for all 24 programs](results/arm64/v8-summary.jsonl),
[JavaScriptCore rates for all 24 programs](results/arm64/jsc-summary.jsonl),
[Wago rates for all 24 programs](results/arm64/wago-summary.jsonl),
[raw samples and module manifest](results/arm64).

## Ryzen 7 7800X3D results

These runs replay against the byte-identical current modules. Rates
are geometric means in MiB/s across all 24 programs.

| Engine | Input | Plain SIMD | Handwritten SIMD | as-simd | vs. plain | At least 1.5× plain | At or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,775 | 26,324 | 42,715 | 2.06× | 16/24 | 22/24 |
| V8 | 1 MiB | 20,463 | 25,134 | 40,441 | 1.98× | 15/24 | 22/24 |
| JavaScriptCore | 64 KiB | 19,946 | 36,962 | 41,652 | 2.09× | 17/24 | 15/24 |
| JavaScriptCore | 1 MiB | 20,271 | 36,143 | 41,021 | 2.02× | 14/24 | 18/24 |
| Wago | 64 KiB | 14,599 | 24,631 | 28,023 | 1.92× | 22/24 | 24/24 |
| Wago | 1 MiB | 15,305 | 26,933 | 31,042 | 2.03× | 23/24 | 22/24 |

Every Wago program reached at least 1.30× plain SIMD at both sizes.
RAID parity reached 1.40× at 64 KiB and 1.41× at 1 MiB. Packed byte
swap reached 1.49× at 64 KiB. The Wago capture ran on Hub through
the persistent SSH socket and shared benchmark lock.
[JavaScript rates and raw samples](results/deployment/a4da7f94/x64),
[Wago rates and raw samples](results/deployment/ryzen-wago-current/x64).

### Earlier Ryzen capture

These are geometric means in MiB/s across the same 24 programs. The runs
used Node 26.10.0 and Bun 1.3.14. The raw samples record background desktop
activity and the module and input digests.

| Engine | Input | Plain SIMD | Handwritten | as-simd | At least 1.5× plain |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,726 | 26,129 | 42,208 | 16 of 24 |
| V8 | 1 MiB | 20,395 | 25,124 | 40,261 | 14 of 24 |
| JavaScriptCore | 64 KiB | 19,852 | 36,799 | 41,099 | 17 of 24 |
| JavaScriptCore | 1 MiB | 20,159 | 35,874 | 40,825 | 15 of 24 |
| Wago | 64 KiB | 14,475 | 24,217 | 27,439 | 23 of 24 |
| Wago | 1 MiB | 15,355 | 26,534 | 30,308 | 23 of 24 |

[V8 rates](results/x64/v8-summary.jsonl),
[JavaScriptCore rates](results/x64/jsc-summary.jsonl),
[Wago rates](results/x64/wago-summary.jsonl),
[raw samples and module manifest](results/x64).

## Reproduce

Use AssemblyScript 0.28.20, Node, Bun, and the
[Wago runner](../stream-order#reproduce) built against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set `arch` to `arm64` or `x64`.

```sh
npm run build:transform
mkdir -p build
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
node corpora/cohort/build.mjs "$arch"
out=build/current-cohort/results-$arch
for engine in v8 jsc wago; do
  atock -t bench -d "as-simd: current cohort $engine" -e 10m -- sh corpora/cohort/measure.sh "$arch" build/twitter.min.json "$out" "$engine" "$WAGO_STREAM_RUNNER"
  node corpora/cohort/report.mjs "$arch" build/twitter.min.json "$out" "$engine"
done
```

Use the host's handoff interval between engine runs where required.
Set `AS_SIMD_COHORT_DIR` for all three commands to compare a new build
without replacing the modules used for the archived run.

To verify the archived native SIMD and SWAR qualification numbers, replay the timing samples.
The verifier reads each capture's revision from its saved summary, builds
both target architectures as needed in temporary detached worktrees, and
compares the recomputed summaries. It checks the original Wasm hashes,
payload, placement, and per-program samples. Replay does not require the
original hardware or a timing lock.

```sh
node corpora/cohort/verify-current.mjs build/twitter.min.json
```

To use prebuilt modules, pass their parent directory as the second
argument. Store the builds at `<root>/<full-revision>/<arch>` with their
original `manifest.json`.

Set `AS_SIMD_BUFFER_PHASE` to an integer from 0 through 63 for
matched buffer placement. Both runners reserve room to start each
module's input buffer at the requested address modulo 64 bytes.
The source and destination offsets within that buffer stay the same.
The receipts record the actual phase, and the report checks it
against the requested value. Rebuild the Wago stream runner for this
mode and use a separate results directory per phase. Unset the phase
when replaying older captures.

### Current M4 Max comparison with matched placement

The build at `18ab5844` compared all 24 programs with the same buffer
placement in plain SIMD, handwritten SIMD, and as-simd. Phase 0 starts
at an address divisible by 64. Phase 1 starts one byte later.

At 1 MiB, the table gives geometric-mean throughput in MiB/s across
all 24 programs. The JavaScript engines compare against handwritten
code in separate pairs.

| Runtime | Phase | Plain SIMD | Handwritten SIMD | as-simd | At least 1.5× plain | At or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 19,024 | 25,748 | 47,612 | 11/24 | 24/24 |
| V8 | 1 | 18,713 | 23,064 | 46,627 | 11/24 | 24/24 |
| JavaScriptCore | 0 | 18,597 | 27,538 | 48,899 | 11/24 | 16/24 |
| JavaScriptCore | 1 | 17,918 | 26,913 | 47,197 | 11/24 | 22/24 |
| Wago | 0 | 13,805 | 28,156 | 40,550 | 23/24 | 24/24 |
| Wago | 1 | 13,676 | 27,803 | 38,671 | 16/24 | 24/24 |

At 64 KiB, the automatic JavaScriptCore `thresholdImage` rate fell
from 102,113 to 69,073 MiB/s across the two phases.
`lumaBrightness` fell from 106,305 to 70,204 MiB/s. At 1 MiB,
JavaScriptCore's phase-1 simple buffer maps were generally near
plain SIMD. Every build passed byte-level output checks, and the
native automatic profiles passed overlap and trap checks. The M4
ran on AC with an active background VM.
[Per-program results and raw samples](results/matched-phases/arm64).

## Direct polyfill and optimized SWAR

### Private scratch for packed stores

The ARM64 speed presets now request scratch privatization after a
successful packed store lowering in a SIMD-free build. The module
analysis keeps scratch words in integer locals when every reader
has a local write in the same region. Existing specialized scratch
presets still apply. Set `AS_SIMD_PACKED_STORE_SCRATCH=0` to isolate
the generalized preset.

Rates below are geometric means across all 24 programs, in MiB/s.
The JavaScript plain-SIMD rates come from separate matched pairs
against the same control. Buffers use phase zero, with 4 MiB per
round. The M4 Max was on AC power with background compilation and
VM activity.

| Runtime | Input | Plain SIMD | Previous optimized SWAR | New default SWAR | Gain vs. previous |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 19,877 | 11,201 | 12,505 | 11.6% |
| V8 | 1 MiB | 19,202 | 11,319 | 12,753 | 12.7% |
| JavaScriptCore | 64 KiB | 19,182 | 11,721 | 13,778 | 17.5% |
| JavaScriptCore | 1 MiB | 18,329 | 11,672 | 14,189 | 21.6% |
| Wago | 64 KiB | 12,553 | 8,689 | 9,065 | 4.3% |
| Wago | 1 MiB | 13,466 | 9,088 | 9,546 | 5.0% |

The new default emitted the same Wasm as explicitly selecting
`AS_SIMD_WORD_SCRATCH=private` on every runtime. Compared with the
previous optimizer at 1 MiB, JavaScriptCore reached 4.59× on complex
conjugation and 2.03× on vector gain, V8 reached 1.58× on image
thresholding, and Wago reached 1.24× on luma brightening.
JavaScriptCore PCM mix lost about 9% at 64 KiB in both batches.
The simpler `AS_SIMD_WORD_SCRATCH=1` strategy also slowed several
other JavaScriptCore kernels. [Per-kernel rates](results/packed-store-scratch/arm64-summary.jsonl),
[raw samples and host snapshot](results/packed-store-scratch/arm64.tar.gz).

Use AssemblyScript 0.28.20, the pinned payload below, and the pinned
Wago stream runner. The build validates SIMD-free Wasm and checks
outputs across overlapping spans, unaligned inputs, and block tails.

```sh
npm run build:transform
arch=arm64
out=build/word-scratch-cohort
sh corpora/cohort/word-scratch.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d "as-simd: packed-store scratch" -e 10m -- \
  sh corpora/cohort/word-scratch.sh "$arch" measure build/twitter.min.json "$out/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results/$arch"
```

To replay the archive, extract it into an empty directory and give
the extracted `results/arm64` path to the reporter after rebuilding
the Wasm modules.

### ARM64 refresh with whole-word min/max

All 24 programs passed output parity across the five build profiles.
This capture fixed buffer phase at zero and used 4 MiB of input per
timing round. The five columns are geometric means in MiB/s for 64 KiB
calls on M4 Max.

| Runtime | Direct polyfill | Optimized SWAR | Plain SIMD | Handwritten SIMD | SIMD-enabled as-simd |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 108 | 11,089 | 19,891 | 26,298 | 53,301 |
| JavaScriptCore | 129 | 11,546 | 17,640 | 34,710 | 52,422 |
| Wago | 91 | 8,560 | 12,395 | 23,890 | 33,168 |

The SIMD-enabled builds reached 2.68×, 2.97×, and 2.68× plain SIMD.
The optimized SWAR builds reached 101.89×, 89.98×, and 94.09× the
object-backed polyfill in their own paired comparisons. The SIMD
module hashes match the preceding native capture. The host snapshots
record background VM and desktop activity.
[Manifest and samples](results/extrema-borrow/arm64) ·
[Targeted min/max results](../byte-windows#minmax-with-whole-word-subtraction).

For this capture and archive replay, use the commands below with
`AS_SIMD_COHORT_SWAR=1`, `AS_SIMD_COHORT_ROUND_BYTES=4194304`, and
`AS_SIMD_BUFFER_PHASE=0`. Pass `65536` as the final argument to both
`measure.sh` and `report.mjs`.

### Earlier comparison

Set `AS_SIMD_COHORT_SWAR=1` for the build and capture to add four SIMD-free
modules. The `polyfill` module uses as-simd's compatibility implementation
with optimizer rewrites disabled. Each `swar-<engine>` module enables the
optimizer with SIMD disabled. The ordinary as-simd build uses the engine's
SIMD-enabled optimizer profile, including mixed GP/SIMD schedules where
selected. All 24 source programs are shared between these configurations.

For new SWAR-inclusive captures, use `AS_SIMD_COHORT_ROUND_BYTES=4194304`
for both measuring and reporting. Direct polyfill timing dominates this
sweep. The shorter round still exercises each 1 MiB input four times,
and archived captures retain their original round size when replayed.

The report adds the direct polyfill and optimized SWAR rates, plus
`vsPolyfill` for the SIMD-enabled profile and `swarVsPolyfill` for the
SIMD-free profile. Each JavaScript ratio comes from its own paired runs.
Wago measures all five variants in the same rotating batch. Rebuild the
Wago stream runner from the current `wago.go` to capture this mode.
Set `AS_SIMD_COHORT_SWAR=0` when replaying a native-only archive with a
build directory that also contains the four SIMD-free modules.

At 64 KiB on M4 Max, the geometric mean across the 24 programs was:

| Engine | Direct polyfill | Optimized SWAR | Plain SIMD | Handwritten SIMD | SIMD-enabled as-simd |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 110 | 11,115 | 20,325 | 27,882 | 55,335 |
| JavaScriptCore | 133 | 11,733 | 19,204 | 35,468 | 63,380 |
| Wago | 93 | 8,682 | 12,729 | 24,617 | 34,270 |

Rates are MiB/s. In the separate paired comparisons, optimized SWAR
reached **101.75×** the direct polyfill, and SIMD-enabled as-simd reached
**2.72×** plain SIMD on V8. On JavaScriptCore the corresponding gains were
**88.56×** and **3.30×**. On Wago they were **93.81×** and **2.69×**. The
SIMD-enabled profile reached 1.5× plain SIMD on 11 V8 programs, 20
JavaScriptCore programs and 18 Wago programs. The direct compatibility implementation represents
vectors with objects. The optimized SWAR path keeps supported operations
in packed integer words, so the polyfill comparison includes the cost of
those objects. The JavaScript runs used Node 26.4.0 and Bun 1.4.0 on AC power
with background VM activity. [Samples and build manifest](results/three-way/arm64).

Selected V8 kernels from the same capture, in MiB/s:

| Workload | Direct polyfill | Optimized SWAR | Plain SIMD | SIMD-enabled as-simd |
| --- | ---: | ---: | ---: | ---: |
| Count UTF-8 code points | 109 | 19,070 | 12,558 | 112,827 |
| Count JSON whitespace | 59 | 8,806 | 6,870 | 58,401 |
| Mix PCM | 191 | 7,768 | 49,588 | 49,188 |

```sh
export AS_SIMD_COHORT_SWAR=1
export AS_SIMD_COHORT_DIR=build/cohort-three-way/$arch
node corpora/cohort/build.mjs "$arch"
# Use the same locked capture and report commands above.
```

## M4 Max default profile confirmation

### Full cohort at `1b3baa20`

The 24-program cohort ran on M4 Max with AssemblyScript 0.28.20 and both
buffer placements. Each timed build was compared against stock and handwritten
SIMD in forward and reverse module order. The portable build used the
transform with its default settings and ran at phase zero.

These are geometric means at 1 MiB. Rates are MiB/s of input.

| Runtime | Profile | Phase | as-simd MiB/s | vs. stock SIMD | vs. handwritten | ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| V8 | Tuned | 0 | 49,065 | 2.50× | 1.88× | 11/24 |
| V8 | Tuned | 1 | 46,498 | 2.47× | 1.99× | 11/24 |
| V8 | Portable | 0 | 29,760 | 1.52× | 1.14× | 11/24 |
| JavaScriptCore | Tuned | 0 | 51,909 | 2.69× | 1.76× | 11/24 |
| JavaScriptCore | Tuned | 1 | 48,775 | 2.70× | 1.79× | 11/24 |
| JavaScriptCore | Portable | 0 | 29,742 | 1.56× | 1.05× | 10/24 |
| Wago | Tuned | 0 | 43,803 | 3.16× | 1.55× | 23/24 |
| Wago | Tuned | 1 | 40,762 | 2.94× | 1.44× | 22/24 |
| Wago | Portable | 0 | 30,671 | 2.21× | 1.08× | 11/24 |

At 1 MiB, tuned V8 and Wago met or exceeded handwritten SIMD on all 24
programs in both placements. Tuned JavaScriptCore did so on 18 aligned
programs and 20 unaligned programs. The kernels below 1.50× stock SIMD
on M4 V8 and JavaScriptCore mostly use a single vector operation per block
in streaming maps. The portable build's largest gains came from text scans.

In a separate phase-zero capture with 1 MiB per round, optimized SWAR
reached 16,761 MiB/s on V8, 17,544 on JavaScriptCore, and 11,285 on Wago.
That was 146×, 125×, and 121× the respective direct polyfills, and 0.86×,
0.93×, and 0.85× stock SIMD in those matched rounds. The native profile
table used 8 MiB per round. The same archives include the 64 KiB results,
per-kernel times, and timing samples.
[M4 tuned capture](results/deployment/1b3baa20/arm64) ·
[M4 portable capture](results/deployment/1b3baa20/arm64/portable).

Rebuild and replay either capture with `corpora/cohort/verify-current.mjs`.
The verifier checks the archived module hashes and recomputes the
summaries from both process orders using the pinned Twitter payload.

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
root=corpora/cohort/results/deployment/1b3baa20/arm64
for capture in "$root" "$root/portable"; do
  atock -t test -- node corpora/cohort/verify-current.mjs --capture="$capture" build/twitter.min.json
done
```

### Portable streaming schedules

On the AMD64 SIMD-free profile, `AS_SIMD_PORTABLE_STREAMS=1` does not
change the 24-program module: both the default and grouped builds from
`52455764` have SHA-256
`f6e22d62e3fcc6c290482123f26258eaaf87b027b7bb1a69b9216c92c990c19e`.
All 24 outputs agree, but timing this switch cannot establish a speedup.
The fallback's two-input map path needs a different scheduling change.

Two existing tuning options were tested on the portable build. Adaptive
unary schedules keep the grouped loop for short buffers and switch to the
compact loop above 256 KiB. Grouped multi-input schedules cover the PCM
maps, luma blend, horizontal morphology, bitmap difference, and RAID
parity. Only these 13 function bodies changed across the two candidates.

Ratios below compare with the portable default at 1 MiB. Each is the
geometric mean across the functions that changed. The two figures cover
buffer phases zero and one.

| Candidate | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Adaptive unary, 7 functions | 1.14× / 1.37× | 0.99× / 0.98× | 0.73× / 0.74× |
| Grouped multi-input, 6 functions | 0.86× / 0.82× | 1.02× / 1.08× | 1.29× / 1.27× |

At 64 KiB the adaptive unary loop stayed within 1.2% of the default in
the affected geometric means. Grouping improved the affected
JavaScriptCore and Wago means by 13–26% while slowing V8 by 26–31%.
Both candidates remain opt-in for the portable profile. The checks
covered output parity and traps after preceding writes.
[Portable schedule capture](results/deployment/1b3baa20/arm64/portable-schedules).

To replay the experiment, use the `1b3baa20` optimizer and the same
compiler and fixture as above. The report validates the rebuilt module
hashes against the capture manifest.

```sh
capture=corpora/cohort/results/deployment/1b3baa20/arm64/portable-schedules
export AS_SIMD_COHORT_DIR=build/portable-schedules AS_SIMD_COHORT_PORTABLE=1
atock -t build -- node corpora/cohort/build.mjs arm64
atock -t build -- env AS_SIMD_STREAM_FACTOR=adaptive node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime --transform ./transform -o "$AS_SIMD_COHORT_DIR/adaptive-unary.wasm"
atock -t build -- env AS_SIMD_PORTABLE_STREAMS=1 node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime --transform ./transform -o "$AS_SIMD_COHORT_DIR/grouped-streams.wasm"
cp "$capture/manifest.json" "$AS_SIMD_COHORT_DIR/manifest.json"
tar -xzf "$capture/samples.tar.gz" -C "$AS_SIMD_COHORT_DIR"
export AS_SIMD_COHORT_ALTERNATIVES=adaptive-unary,grouped-streams
export AS_SIMD_COHORT_SWAR=0 AS_SIMD_COHORT_ROUND_BYTES=8388608
for phase in 0 1; do
  export AS_SIMD_BUFFER_PHASE="$phase"
  for engine in v8 jsc wago; do
    node corpora/cohort/report.mjs arm64 build/twitter.min.json "$AS_SIMD_COHORT_DIR/phase-$phase" "$engine"
  done
done
```

### Current binaries at `cc9d0c48`

The full 24-program cohort rebuilt successfully for ARM64 and AMD64.
All 18 modules match the corresponding `65051bd2` binaries by SHA-256,
including the native engine profiles and the SIMD-free profiles. The
rebuilt modules passed the output checks, the native tail and trap
checks, and feature validation with SIMD and relaxed SIMD disabled for
the SIMD-free profiles. The replay uses the previous timing samples
and verifies them against the rebuilt binaries. On the aligned 1 MiB
M4 corpus, the rates therefore still describe these binaries: 2.49×
plain SIMD on V8, 2.75× on JavaScriptCore, and 3.17× on Wago. AMD64
results are from the archived Ryzen capture.
[Current manifests and hash comparisons](results/deployment/cc9d0c48).

With revision `cc9d0c48` checked out, rebuild both target profiles and
replay the archived timings against them:

```sh
root=build/cohort-identity-cc9d0c48
for arch in arm64 x64; do
  AS_SIMD_COHORT_DIR="$root/$arch" AS_SIMD_COHORT_SWAR=1 node corpora/cohort/build.mjs "$arch"
  node corpora/cohort/compare-builds.mjs --identity \
    "corpora/cohort/results/deployment/65051bd2/$arch/manifest.json" "$root/$arch"
done
node corpora/cohort/verify-current.mjs --revision=65051bd2 --against="$root" build/twitter.min.json
```

The identity comparison exits with a nonzero status if any rebuilt
module differs from the archive. The replay verifies both the complete
manifest and the hashes of the modules used by each receipt.

### Default profiles at `65051bd2`

The full 24-program cohort was rebuilt for ARM64 and x64 from the
same revision. All 24 exports passed the output checks with and
without Wasm SIMD. Both sets of SIMD-free modules validated with
SIMD and relaxed SIMD disabled.

These are geometric means at 1 MiB per call. Phase 0 places the buffers
on 64-byte boundaries. Phase 1 starts each buffer one byte later.
The M4 V8 and Wago rows use new paired timings. The M4 JavaScriptCore
and Ryzen rows replay earlier receipts after verifying that the plain,
handwritten, and automatic modules match the rebuilt hashes.

| Host | Runtime | Phase | as-simd MiB/s | vs. plain SIMD | vs. handwritten SIMD | ≥1.5× plain | ≥ handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 0 | 45,071 | 2.49× | 1.90× | 11/24 | 24/24 |
| M4 Max | V8 | 1 | 44,449 | 2.50× | 2.06× | 11/24 | 24/24 |
| M4 Max | JavaScriptCore | 0 | 48,870 | 2.75× | 1.77× | 11/24 | 17/24 |
| M4 Max | JavaScriptCore | 1 | 45,495 | 2.70× | 1.76× | 11/24 | 18/24 |
| M4 Max | Wago | 0 | 41,187 | 3.17× | 1.56× | 21/24 | 24/24 |
| M4 Max | Wago | 1 | 37,467 | 2.93× | 1.44× | 21/24 | 24/24 |
| Ryzen 7 7800X3D | V8 | — | 40,441 | 1.98× | 1.61× | 15/24 | 22/24 |
| Ryzen 7 7800X3D | JavaScriptCore | — | 41,021 | 2.02× | 1.16× | 14/24 | 18/24 |
| Ryzen 7 7800X3D | Wago | — | 31,042 | 2.03× | 1.15× | 23/24 | 22/24 |

All eleven byte scanners cleared 1.5× plain SIMD on both M4 JavaScript
engines at 1 MiB. The thirteen streaming maps each stayed below that
threshold. On M4 Wago, all 24 aligned kernels passed at 64 KiB. At
1 MiB the lowest aligned ratios were RAID parity (1.44×), bitmap
difference (1.48×) and PCM mix (1.48×). One byte off alignment, the
lowest were PCM residual (1.36×), luma blend (1.46×) and bitmap
difference (just under 1.5×). The new capture ran on AC with background
virtualization and wasm.fyi activity.

The aligned 64 KiB SIMD-free comparison used 1 MiB of input per timing
round. The figures below compare directly with the allocating SIMD
polyfill from the same source.

| Runtime | Direct polyfill MiB/s | Optimized SWAR MiB/s | vs. direct polyfill |
| --- | ---: | ---: | ---: |
| V8 | 104 | 15,416 | 148.87× |
| JavaScriptCore | 126 | 16,066 | 128.00× |
| Wago | 87 | 10,146 | 116.39× |

The verifier rebuilds the exact revision and replays the new captures
and the hash-matched earlier receipts. The archive also includes the
individual rates at both native input sizes and the per-kernel SWAR
comparison. [Manifests, samples and summaries](results/deployment/65051bd2).

```sh
node corpora/cohort/verify-current.mjs --revision=65051bd2 build/twitter.min.json
```

### ARM64 qualification at `ba17993d`

The paired sweep used both operation orders, matched buffer placement,
and 8 MiB per timing round. Each rate is the geometric mean of the
automatic build across all 24 unchanged programs. Phase 0 is aligned to
64 bytes, and phase 1 starts one byte later. The host ran on AC power
with a background VM and indexing activity.

| Runtime | Phase | Input | Automatic MiB/s | vs. plain SIMD | vs. handwritten SIMD | ≥1.5× plain | ≥ handwritten |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 64 KiB | 52,253 | 2.71× | 1.95× | 11/24 | 22/24 |
| V8 | 0 | 1 MiB | 45,404 | 2.50× | 1.90× | 11/24 | 24/24 |
| JavaScriptCore | 0 | 64 KiB | 60,107 | 3.28× | 1.78× | 20/24 | 19/24 |
| JavaScriptCore | 0 | 1 MiB | 48,870 | 2.75× | 1.77× | 11/24 | 17/24 |
| Wago | 0 | 64 KiB | 35,333 | 2.94× | 1.52× | 24/24 | 24/24 |
| Wago | 0 | 1 MiB | 40,958 | 3.17× | 1.56× | 23/24 | 24/24 |
| V8 | 1 | 64 KiB | 45,543 | 2.48× | 1.97× | 11/24 | 20/24 |
| V8 | 1 | 1 MiB | 43,718 | 2.48× | 2.04× | 11/24 | 24/24 |
| JavaScriptCore | 1 | 64 KiB | 52,739 | 3.06× | 1.85× | 15/24 | 20/24 |
| JavaScriptCore | 1 | 1 MiB | 45,495 | 2.70× | 1.76× | 11/24 | 18/24 |
| Wago | 1 | 64 KiB | 28,852 | 2.41× | 1.25× | 15/24 | 20/24 |
| Wago | 1 | 1 MiB | 35,882 | 2.80× | 1.39× | 15/24 | 22/24 |

Wago's aligned 1 MiB exception was disjoint RAID parity at **1.43×**.
On the JavaScript engines the eleven byte scanners passed at 1 MiB.
The thirteen streaming output kernels ranged from 0.91–1.09× plain
SIMD on aligned V8 and 0.94–1.30× on aligned JavaScriptCore. The
SIMD-free modules also passed the cohort's byte-level correctness and
strict Wasm feature checks. The table measures native SIMD throughput.
[Raw timings, Wasm hashes, and per-kernel results](results/deployment/ba17993d/arm64).

Use the reproduction commands above with `AS_SIMD_COHORT_ROUND_BYTES=8388608`
and one output directory per `AS_SIMD_BUFFER_PHASE`. For the native timing
comparison, set `AS_SIMD_COHORT_SWAR=0`. The archived build manifest includes
the separate SIMD-free correctness modules. To rebuild this revision and
verify its recorded results without running new timings:

```sh
node corpora/cohort/verify-current.mjs --revision=ba17993d build/twitter.min.json
```

### Earlier M4 Max confirmation

A fresh build at `ffc95315` used each runtime's default as-simd profile.
The table gives geometric mean MiB/s across the 24 kernels at 1 MiB.
The paired runs used AC power with background VM activity.

| Engine | Plain SIMD | Handwritten SIMD | as-simd | Speedup vs. plain SIMD | Kernels at or above hand |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 18,904 | 25,344 | 47,087 | 2.49× | 24/24 |
| JavaScriptCore | 17,511 | 26,828 | 45,516 | 2.60× | 20/24 |
| Wago | 13,236 | 26,712 | 38,729 | 2.93× | 24/24 |

[Build manifest, raw samples, and per-kernel results at both sizes](results/deployment/arm64).

### M4 Max after complementary byte counts

The default profiles at `e7251d0e` were measured across the full cohort.
The table shows geometric mean MiB/s at 1 MiB.

| Engine | Plain SIMD | Handwritten SIMD | as-simd | Speedup vs. plain SIMD | Kernels ≥1.5× plain | Kernels at or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 19,114 | 24,983 | 47,629 | 2.49× | 11/24 | 24/24 |
| JavaScriptCore | 18,394 | 26,815 | 48,093 | 2.61× | 11/24 | 17/24 |
| Wago | 13,536 | 27,571 | 39,875 | 2.95× | 23/24 | 24/24 |

At 64 KiB the respective speedups over plain SIMD were 2.69×, 3.32×,
and 2.69×. [Build manifest, raw samples, and per-kernel rates](results/deployment/arm64-complement).

### M4 Max at `a4da7f94`

The sweep rebuilt the 24 unchanged programs with each engine's default
profile. The host was on AC power. The raw samples record background
browser and VM activity.

| Engine | Input | Plain SIMD | Handwritten SIMD | as-simd | vs. plain | At least 1.5× | At or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 19,598 | 26,708 | 53,394 | 2.72× | 11/24 | 23/24 |
| V8 | 1 MiB | 19,024 | 25,333 | 47,863 | 2.52× | 11/24 | 24/24 |
| JavaScriptCore | 64 KiB | 19,329 | 35,457 | 62,882 | 3.25× | 19/24 | 17/24 |
| JavaScriptCore | 1 MiB | 18,153 | 27,269 | 47,542 | 2.62× | 11/24 | 14/24 |
| Wago | 64 KiB | 12,429 | 24,211 | 33,471 | 2.69× | 16/24 | 24/24 |
| Wago | 1 MiB | 13,224 | 27,089 | 39,245 | 2.97× | 23/24 | 24/24 |

The 1 MiB Wago exception was RAID parity at **1.42×** plain SIMD.
On V8 and JavaScriptCore, the eleven byte scanners account for all
1 MiB results above 1.5×. The thirteen streaming output kernels
measured 0.98–1.08× on V8 and 0.98–1.25× on JavaScriptCore.
[M4 build manifest, raw samples, and all per-kernel rates](results/deployment/a4da7f94/arm64).

## Ryzen default profile confirmation

### Ryzen 9 5950X at `1b3baa20`

The tuned AMD64 profiles ran over the persistent connection to `remote`,
pinned to logical CPU 2. The source revision, compiler version, and
fixture match the M4 qualification. The runtimes were Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`. Host snapshots recorded concurrent wasm.fyi processes.

These are geometric means at 1 MiB. Rates are MiB/s of input.

| Runtime | Phase | as-simd MiB/s | vs. stock SIMD | vs. handwritten | ≥1.5× stock |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 36,073 | 2.13× | 1.79× | 16/24 |
| V8 | 1 | 31,617 | 2.06× | 1.72× | 14/24 |
| JavaScriptCore | 0 | 36,281 | 1.93× | 1.19× | 12/24 |
| JavaScriptCore | 1 | 31,315 | 1.86× | 1.19× | 11/24 |
| Wago | 0 | 28,493 | 2.15× | 1.16× | 22/24 |
| Wago | 1 | 22,844 | 2.47× | 1.10× | 24/24 |

In the separate phase-zero capture with 1 MiB per round, optimized SWAR
reached 5,771 MiB/s on V8, 6,588 on JavaScriptCore, and 4,076 on Wago.
That is 78.1×, 77.0×, and 73.8× the direct polyfill, or 0.38×, 0.41×,
and 0.58× stock SIMD in those rounds. The archive includes 64 KiB and
1 MiB results for all profiles, both process orders, and the exact module
hashes. Replay with `verify-current.mjs --capture=corpora/cohort/results/deployment/1b3baa20/x64`
and the same pinned payload as on M4.
[Ryzen capture](results/deployment/1b3baa20/x64).

### Ryzen 9 5950X at `d3bdde6f`

The 24-program AMD64 corpus ran on the online `remote` host. All nine
Wasm modules matched the previous verified AMD64 build by SHA-256.
The capture used Node 26.4.0, Bun 1.4.0 release, and Wago
`227dfd64`, cross-built with Go 1.27.1 for Linux AMD64. Both input
sizes ran with matching buffer placement in both process orders.

These are geometric means at 1 MiB. Phase 0 aligns the buffers to
64 bytes. Phase 1 starts each buffer one byte later.

| Runtime | Phase | as-simd MiB/s | vs. plain SIMD | vs. handwritten SIMD | ≥1.5× plain | ≥ handwritten |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 36,754 | 2.10× | 1.79× | 16/24 | 21/24 |
| V8 | 1 | 29,977 | 1.92× | 1.64× | 13/24 | 19/24 |
| JavaScriptCore | 0 | 35,591 | 1.98× | 1.18× | 15/24 | 20/24 |
| JavaScriptCore | 1 | 29,925 | 1.72× | 1.09× | 11/24 | 19/24 |
| Wago | 0 | 28,360 | 2.09× | 1.16× | 21/24 | 21/24 |
| Wago | 1 | 24,159 | 2.43× | 1.10× | 24/24 | 18/24 |

At 64 KiB Wago cleared 1.5× plain SIMD on all 24 aligned programs
and 23 unaligned programs. At aligned 1 MiB its three misses were
PCM mix (1.27×), PCM residual (1.30×), and luma blend (1.37×).

The separate aligned SWAR capture paired directly against the
polyfill, plain SIMD, and handwritten SIMD. It used 1 MiB per timing
round across both input sizes. At 1 MiB the optimized SWAR rates
were 5,295 MiB/s on V8, 6,856 on JavaScriptCore, and 4,225 on Wago.
That is 98.35×, 81.53×, and 87.83× the corresponding direct polyfill
and 0.38×, 0.42×, and 0.53× the corresponding plain SIMD measured
in those rounds. The native table above used 8 MiB per round.

The host recorded background wasm.fyi processes. The atock foreground
client returned success after writing the final snapshot. Its daemon
recorded an orphaned-child exit. All receipts replayed with matching
input hashes, module hashes, buffer phases, round sizes, and sample
medians.
[Raw timing receipts](results/deployment/ryzen-5950x-d3bdde6f/x64/x64.tar.gz) ·
[Per-kernel rates](results/deployment/ryzen-5950x-d3bdde6f/x64/summary.jsonl) ·
[Module hashes](results/deployment/ryzen-5950x-d3bdde6f/x64/manifest.json) ·
[Runtime and capture details](results/deployment/ryzen-5950x-d3bdde6f/x64/run.json).

Build with `AS_SIMD_COHORT_SWAR=1` and `corpora/cohort/build.mjs x64`.
Place the resulting modules, pinned Twitter payload, and Linux Wago
runner in the benchmark working directory on the AMD64 host. The
measurement driver also needs `corpora/cohort/measure.sh`,
`corpora/applications/run.mjs`, and `corpora/host-snapshot.mjs`.
With Node and Bun in `PATH`, run:

```sh
atock --on remote -t bench -d 'as-simd: 5950X SIMD and SWAR cohort' -e 6m -- sh -eu -c '
  cd "$1"
  export PATH="$PWD/bin:$PATH" AS_SIMD_COHORT_DIR="$PWD/modules"
  sh corpora/cohort/measure-deployment.sh x64 payload.json results ./wago
' sh "$REMOTE_BENCH_DIR"
```

To replay the archived results locally, extract the receipts and run
`AS_SIMD_COHORT_DIR="$MODULES" sh corpora/cohort/report-deployment.sh x64 build/twitter.min.json "$RESULTS"`.
`$RESULTS` is the extracted `results` directory.

The same revision and compiler produced the x64 builds. These are
geometric mean rates in MiB/s across all 24 kernels at 1 MiB.

| Engine | Plain SIMD | Handwritten SIMD | as-simd | Speedup vs. plain SIMD | Kernels ≥1.5× plain | Kernels at or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 20,480 | 25,223 | 39,944 | 1.95× | 14/24 | 22/24 |
| JavaScriptCore | 20,386 | 36,221 | 40,902 | 2.01× | 14/24 | 15/24 |
| Wago | 15,505 | 26,804 | 30,629 | 1.98× | 22/24 | 23/24 |

[Build manifest, raw samples, and per-kernel results at both sizes](results/deployment/x64).

### Ryzen after complementary byte counts and interval scheduling

The default profiles at `8dca9893` ran the same 24 kernels on the Ryzen
7 7800X3D. Rates are geometric mean MiB/s at 1 MiB.

| Engine | Plain SIMD | Handwritten SIMD | as-simd | Speedup vs. plain SIMD | Kernels ≥1.5× plain | Kernels at or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 20,520 | 25,192 | 40,463 | 1.97× | 12/24 | 22/24 |
| JavaScriptCore | 20,211 | 36,009 | 41,448 | 2.05× | 12/24 | 19/24 |
| Wago | 15,528 | 26,779 | 30,500 | 1.96× | 22/24 | 23/24 |

At 64 KiB the respective speedups over plain SIMD were 2.05×, 2.08×,
and 1.89×. V8 hexadecimal digit classification reached 4.84× plain SIMD
at 1 MiB, JavaScriptCore reached 4.45× on the same kernel, and Wago reached
3.46× on URI unreserved character classification.
[Build manifest, raw samples, and per-kernel rates](results/deployment/x64-complement).

### Ryzen JavaScript engines at `a4da7f94`

These rates use the same 24 programs and source revision as the M4
sweep above. Throughput is the geometric mean in MiB/s.

| Engine | Input | Plain SIMD | Handwritten SIMD | as-simd | vs. plain | At least 1.5× | At or above hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 20,775 | 26,324 | 42,715 | 2.06× | 16/24 | 22/24 |
| V8 | 1 MiB | 20,463 | 25,134 | 40,441 | 1.98× | 15/24 | 22/24 |
| JavaScriptCore | 64 KiB | 19,946 | 36,962 | 41,652 | 2.09× | 17/24 | 15/24 |
| JavaScriptCore | 1 MiB | 20,271 | 36,143 | 41,021 | 2.02× | 14/24 | 18/24 |

[Ryzen build manifest, raw samples, and per-kernel rates](results/deployment/a4da7f94/x64).

The AMD64 follow-up recovered the one-byte-offset PCM regression in V8
and JavaScriptCore and the corresponding JavaScriptCore RAID parity
regression. [PCM and parity schedule comparison](../stream-order/pcm-x64).

### JavaScriptCore single-input loop widths

The width sweep measures compact loops and two-, four-, and eight-vector
groups across all 24 kernels. The direct handwritten pair checks whether
the gap in the image threshold and brightness loops reproduces on the same
host. Each width comparison changes only the single-input unroll setting.
The remaining pairs isolate constant hoisting and compare two loop
backedges. A group count decrements once per unrolled group. The destination
cursor variant (`AS_SIMD_STORE_SENTINEL=unary`) instead compares the pointer
already updated by the store loop against its final value.

At 64 KiB, the default threshold loop reached 72,767 MiB/s against
95,253 for handwritten SIMD. At 1 MiB it reached 57,503 against 54,013.
The two-vector and eight-vector schedules lost throughput on the seven
single-input kernels at 64 KiB. The end-cursor profile held near parity on
the threshold kernel at 64 KiB and gained 3.5% at 1 MiB. The apparent 6.3%
aggregate end-cursor gain at 64 KiB included a disrupted conjugation run
in one process order. The end-cursor rewrite remains opt-in.
[Manifest, paired samples and per-kernel rates](results/jsc-streams).

```sh
node corpora/cohort/build-v8-streams.mjs jsc
out=build/jsc-streams/results
atock -t bench -d 'as-simd: M4 JavaScriptCore loop widths' -e 10m -- \
  sh corpora/cohort/measure-v8-streams.sh build/twitter.min.json "$out" jsc
node corpora/cohort/report-v8-streams.mjs build/twitter.min.json "$out" jsc
```

### Standalone image threshold

This sweep builds the same threshold export by itself to check the effect
of module layout. It pairs the generated loop with plain and handwritten
SIMD and separately tests constant hoisting and the cursor backedge. The
handwritten experiment alternates SIMD blocks with two packed integer
comparisons. The all-SWAR group and four-vector SIMD group use the same
16-byte stepping and SIMD tail. Bounds checks preserve the full-width store
on spans where a split store could expose partial writes.

On the M4 Max, the standalone JavaScriptCore build reached 105,511 MiB/s
against 104,366 for handwritten SIMD at 64 KiB. The corresponding full
cohort comparison was 72,767 against 95,253 MiB/s. At 1 MiB the standalone
rates were 55,733 and 55,194 MiB/s. The mixed handwritten schedule reached
0.39× the all-SIMD schedule on JavaScriptCore and 0.50× on V8 at 64 KiB.
The experiment leaves the default schedule in place.
[JavaScriptCore samples](results/threshold/arm64-jsc),
[V8 samples](results/threshold/arm64-v8).

```sh
arch=arm64
for engine in jsc v8; do
  node corpora/cohort/threshold.mjs build "$arch" "$engine"
  atock -t bench -d "as-simd: standalone threshold $engine" -e 10m -- \
    node corpora/cohort/threshold.mjs measure "$arch" "$engine" build/twitter.min.json
  node corpora/cohort/threshold.mjs report "$arch" "$engine" build/twitter.min.json
done
```

## M4 Max V8 buffer loops

The streaming sweep compares compact, two-vector and default single-input
loops while keeping the rest of the V8 transform enabled. It also isolates
the short-buffer paired schedule for multi-input loops. A second set of
comparisons forces TurboFan from startup with `--no-liftoff`. This checks
whether the throughput differences persist when both modules use the same
compiler tier. Results include the full cohort and the seven single-input
buffer kernels.

| V8 tier | Input | Compact / default, seven single-input loops | Compact / default, all 24 |
| --- | ---: | ---: | ---: |
| Default | 64 KiB | 0.776× | 0.926× |
| TurboFan | 64 KiB | 0.780× | 0.931× |
| Default | 1 MiB | 1.097× | 1.020× |
| TurboFan | 1 MiB | 1.090× | 1.019× |

In the default tier at 1 MiB, compact loops raised thresholding from
48,059 to 53,373 MiB/s, luminance adjustment from 46,041 to 51,226 MiB/s,
and byte swapping from 46,769 to 51,548 MiB/s. The effect persisted when
both Wasm modules used TurboFan from startup. Short inputs benefited from
unrolling. The runs used Node 26.4.0 on AC power with background VM activity.
[Per-program rates](results/v8-streams/summary.jsonl),
[raw samples](results/v8-streams).

```sh
node corpora/cohort/build-v8-streams.mjs
out=build/v8-streams/results
atock -t bench -d 'as-simd: M4 V8 stream widths and tiers' -e 10m -- \
  sh corpora/cohort/measure-v8-streams.sh build/twitter.min.json "$out"
node corpora/cohort/report-v8-streams.mjs build/twitter.min.json "$out"
```

The ARM64 V8 profile uses the ordinary unroll width through 256 KiB and
the compact loop above that cutoff. The sizing rule applies to counted,
contiguous streams with a single vector operation per 16-byte block. At
1 MiB it improved the seven single-input kernels by 9.2% and the full cohort
by 3.3% over the previous
V8 transform. With TurboFan forced, the corresponding gains were 10.6% and
3.0%. At 128 KiB and 256 KiB, the full-cohort rates stayed within 0.6% in
both tiers. [Size sweep](results/v8-streams-adaptive/summary.jsonl).

Against handwritten SIMD in a direct paired run, the selected profile
reached 51,263 MiB/s versus 26,126 at 64 KiB and 47,077 versus 25,282 at
1 MiB. It reached parity or better on all 24 programs at 64 KiB and 23
programs at 1 MiB. RAID parity was the exception at 1 MiB, with 25,419 MiB/s
against 27,501 for the handwritten code.
[Handwritten comparison at `e3eb8240`](results/v8-streams-hand/summary.jsonl).

With three-input folding enabled, a fresh paired run measured 46,509
MiB/s against 24,983 for handwritten SIMD at 1 MiB. All 24 programs met
or exceeded the handwritten rate. RAID parity reached 27,832 versus
27,436 MiB/s, and it was the only cohort function whose Wasm body changed
with this pass. At 64 KiB the geometric means were 53,765 and 27,602 MiB/s,
and 21 programs met or exceeded their handwritten rates.
[Current handwritten comparison](results/v8-streams-ternary/summary.jsonl).

Set `AS_SIMD_STREAM_FACTOR=4` for the previous unroll policy, `1` for compact
single-input loops, or `2` for two-vector groups. To reproduce the size sweep, pass
`adaptive` as the third argument to the measurement and reporting scripts
and use a separate output directory. Pass `hand` to compare the selected
schedule directly with handwritten SIMD at 64 KiB and 1 MiB. Compact loops
still apply eligible bulk-memory rewrites. The optional fourth argument
to both scripts selects a separate Wasm build directory.

### Large two-input maps on ARM64 V8

`AS_SIMD_COMPACT_CURSOR=large-binary` uses a destination end cursor for
two-input vector loops with one arithmetic operation when the input
spans more than 256 KiB. Four vectors share a backedge, and addresses
come from the destination cursor and two fixed deltas. The original
loop handles short buffers and the final partial group. The build
verifies that the four changed programs are PCM mix and residual,
luma blend, and bitmap difference. The tests cover the cutoff,
partial groups, overlaps, and traps after earlier writes.

The four affected kernels lost throughput at 1 MiB in both module
orders and both V8 tiers. With normal tiering, the loss was 3.8%
against the current default. With TurboFan forced it was 6.2%, with
more variation in bitmap difference. The grouped cursor remains
opt-in. The M4 Max ran on AC power with background VM and media
analysis activity.

| V8 tier | Four kernels vs. default | Four kernels vs. plain SIMD | Four kernels vs. handwritten | 24-program cohort vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| Normal tiering | 0.962× | 0.929× | 1.001× | 2.474× |
| TurboFan | 0.938× | 0.933× | 1.007× | 2.486× |

Each column at 1 MiB is a separately paired geometric mean. The
24-program results include optimizations unrelated to this cursor.
[Per-program MiB/s and ratios](results/v8-streams-binary-cursor/summary.jsonl),
[raw samples and build manifest](results/v8-streams-binary-cursor/arm64.tar.gz).

```sh
npm run build:transform
node corpora/cohort/build-v8-streams.mjs v8 binary-cursor
out=build/v8-streams-binary-cursor/results
atock -t bench -d 'as-simd: ARM64 V8 large binary maps' -e 4m -- \
  sh corpora/cohort/measure-v8-streams.sh build/twitter.min.json "$out" binary-cursor
node corpora/cohort/report-v8-streams.mjs build/twitter.min.json "$out" binary-cursor
```

Extract the archived samples and pass the extracted directory as
`"$out"` to replay the report against the rebuilt modules.

### Carrying completed results across binary stream backedges

This experiment keeps two computed vectors live across each tile's
lookahead loads. The matched four-vector control carries input vectors
and evaluates the arithmetic at the stores. The completed-result variant
reuses the input locals after computing the pair. Both schedules use
the same span and overlap guards and drain the last tile without reading
beyond it. The ordinary optimized loop handles short and unsafe spans.

The ARM64 speed-build option `AS_SIMD_BINARY_RESULT_PIPELINE` accepts
`loads4`, `4`, and `8`. It applies to PCM mix, PCM residual, luma blend,
and bitmap difference at 64 KiB and above. The build verifies that only
those four bodies change and that the first store in the completed-result
loop precedes the first saturating add in PCM mix. The output checks
include overlap, tails, and bytes written before a trap.

M4 Max geometric means below cover the four changed kernels at 1 MiB.
Phase 0 aligns each buffer to 64 bytes. Phase 1 starts each buffer one
byte later. The default rates come from the plain-SIMD comparison, and
each schedule ratio uses its paired default. Wago rotated all modules
in the same rounds.

| Runtime | Phase | Default MiB/s | Carry loads, four vectors | Carry results, four vectors | Carry results, eight vectors |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 36,546 | 0.954× | 0.885× | 0.929× |
| JavaScriptCore | 0 | 38,309 | 1.004× | 1.008× | 0.821× |
| Wago | 0 | 35,932 | 0.982× | 0.982× | 0.930× |
| V8 | 1 | 32,039 | 0.714× | 0.804× | 0.733× |
| JavaScriptCore | 1 | 40,034 | 0.682× | 0.699× | 0.700× |
| Wago | 1 | 31,695 | 0.797× | 0.790× | 0.791× |

At 64 KiB, the variant ratios ranged from 0.31× to 0.99× across
the six runtime and placement combinations. The experiment stays opt-in.
All five native controls match the verified `65051bd2` cohort byte for
byte. The M4 ran on AC power with an active VM and a wasm.fyi process.
[Raw samples and per-kernel rates](results/binary-result-pipeline/arm64.tar.gz),
[module hashes](results/binary-result-pipeline/manifest.json),
[host snapshot](results/binary-result-pipeline/host.json).

To replay the timings, rebuild revision `f9b4b519`, extract the archive,
and run the reporter for each phase and engine:

```sh
npm run build:transform
export AS_SIMD_COHORT_DIR=build/binary-result-pipeline/arm64
export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
node corpora/cohort/build-unary-pipeline.mjs result-pipeline
out=build/binary-result-pipeline/replay
mkdir -p "$out"
tar -xzf corpora/cohort/results/binary-result-pipeline/arm64.tar.gz -C "$out"
for phase in 0 1; do
  for engine in v8 jsc wago; do
    AS_SIMD_BUFFER_PHASE="$phase" \
      AS_SIMD_COHORT_ALTERNATIVES="result-loads4-$engine,result-4-$engine,result-8-$engine" \
      node corpora/cohort/report.mjs arm64 build/twitter.min.json "$out/phase-$phase" "$engine"
  done
done
```

### ARM64 Wago single-input load pipeline

The default schedules 64-byte groups for one-operation maps once the input
reaches 64 KiB and both effective buffer addresses are 16-byte aligned.
It loads the first pair of the next group before retiring the current
group's final pair. The compiler checks full spans and forward-safe
overlap before moving those loads, and drains the final group without a
lookahead. The original loop handles the tail and unsafe spans. Existing
in-place fixed-point paths precede this schedule.

The six changed programs are PCM magnitude, luminance adjustment,
image thresholding, floating-point gain and bias, and complex conjugation.
The final build matches native SIMD for shifted aliases, threshold-sized
spans, partial groups, and trap prefixes. The Wago default is byte-identical
to explicitly selecting `AS_SIMD_UNARY_STREAM_SCHEDULE=pipe4`. Setting it
to `0` produces the previous Wago module byte-for-byte. The V8 and
JavaScriptCore defaults are also byte-identical to their previous builds.

Rates are geometric mean input MiB/s across the six maps on M4 Max.

| Buffer addresses | Input size | Plain SIMD | Handwritten SIMD | Previous transform | New default | Gain vs. previous |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Aligned | 64 KiB | 23,974 | 31,970 | 35,245 | 47,814 | 1.36× |
| Aligned | 1 MiB | 26,535 | 37,303 | 42,603 | 54,922 | 1.29× |
| One byte misaligned | 64 KiB | 23,080 | 30,694 | 34,471 | 34,372 | 1.00× |
| One byte misaligned | 1 MiB | 25,743 | 35,692 | 39,134 | 39,227 | 1.00× |

At 1 MiB aligned, the six maps reached 2.04–2.09× plain SIMD. The
full cohort reached 42,833 MiB/s, 3.14× plain SIMD and 6.3% above the
previous Wago transform. Twenty-three of 24 programs met 1.5× plain
SIMD, and all 24 met or exceeded handwritten SIMD. RAID parity reached
1.43× plain SIMD. At one-byte misalignment, 15 of 24 met 1.5× plain SIMD.
The geometric mean for the six maps stayed within 0.3% of the previous
transform at 16 KiB in both address phases.

The aligned schedule sweep at `f69383e1` compared end-relative pairs
with four- and eight-vector pipelines. The four-vector pipeline measured
0.87× the previous V8 default and 0.99× the previous JavaScriptCore default
at 1 MiB. On Wago, the first default at `07b71932` let unaligned spans
enter the pipeline and reached 0.29× its previous 64 KiB throughput.
The 16-byte alignment guard at `2a357933` restored that throughput.
Both captures record background desktop and VM activity on AC power.
[Aligned schedule sweep](results/arm64-unary-pipeline-sweep.tar.gz),
[default comparisons and host snapshots](results/arm64-wago-unary-pipeline.tar.gz).

```sh
npm run build:transform
root=build/unary-pipeline-aligned
input=build/twitter.min.json
export AS_SIMD_COHORT_DIR="$root/arm64"
export AS_SIMD_COHORT_ROUND_BYTES=16777216 AS_SIMD_COHORT_ALTERNATIVES=unary-control-wago
node corpora/cohort/build-unary-pipeline.mjs selected
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
atock -t bench -d 'as-simd: ARM64 Wago unary pipeline' -e 10m -- sh -eu -c '
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    sh corpora/cohort/measure.sh arm64 "$1" "$2/results/phase-$phase" wago "$2/wago-build/wago" 16384 65536 1048576
  done
' sh "$input" "$root"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/cohort/report.mjs arm64 "$input" "$root/results/phase-$phase" wago 16384 65536 1048576
done
```

### Peeling misaligned unary maps

`AS_SIMD_UNARY_STREAM_ALIGN=1` uses the same pipeline in the middle of a
misaligned unary map when the input and output share an address phase and
peeling preserves the SIMD lane boundaries. The existing alignment pass
handles the two edges. Exact aliases write each byte once. Full-span and
alias checks keep shifted overlaps and faults on the original path.

The table shows geometric means across the six unary maps on M4 Max with
Wago. Both sizes use paired module orders. Byte offsets are relative to a
16-byte boundary in both buffers.

| Shared offset | Inline peel at 64 KiB vs. default | Inline peel at 1 MiB vs. default | Inline peel at 1 MiB, MiB/s |
| --- | ---: | ---: | ---: |
| 0 | 0.94× | 0.98× | 54,748 |
| 1 | 1.00× | 1.03× | 41,494 |
| 4 | 0.54× | 1.07× | 46,421 |
| 8 | 0.42× | 1.09× | 49,627 |

At 1 MiB with an eight-byte offset, all six maps gained 3.0–13.0%
over the default and reached 1.76–1.90× plain SIMD. The two byte maps
also gained 7.4% and 11.1% with a one-byte offset, where the wider
lane maps retain their original lane boundaries. Cache-sized buffers
regressed, so the inline peel remains opt-in. An outlined candidate at
`3729223b` moved the peeled work into a separate function and used a
256 KiB cutoff. It reached 0.31× the default on aligned 1 MiB inputs
even though those inputs skip the helper. That variant was reverted.
The existing V8, JavaScriptCore, and Wago defaults are byte-identical
to the builds before this experiment. Both runs logged background activity
on AC power. [Both variants, raw receipts and build manifests](results/arm64-wago-unary-peel.tar.gz).

```sh
npm run build:transform
root=build/unary-peeled
input=build/twitter.min.json
export AS_SIMD_COHORT_DIR="$root/arm64"
export AS_SIMD_COHORT_ROUND_BYTES=16777216 AS_SIMD_COHORT_ALTERNATIVES=peel-wago
node corpora/cohort/build-unary-pipeline.mjs peeled
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
atock -t bench -d 'as-simd: Wago unary alignment peel' -e 10m -- sh -eu -c '
  for phase in 0 1 4 8; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    sh corpora/cohort/measure.sh arm64 "$1" "$2/results/phase-$phase" wago "$2/wago-build/wago" 65536 1048576
  done
' sh "$input" "$root"
for phase in 0 1 4 8; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/cohort/report.mjs arm64 "$input" "$root/results/phase-$phase" wago
done
```

### Reconstructing misaligned SIMD lanes

`AS_SIMD_UNARY_SHIFTED_STREAM=loads`, `stores`, or `both` tries an
aligned-access schedule for a single-input map. The schedule handles
halfword and word maps at a byte offset. The load version retains one
aligned vector across iterations and uses a fixed shuffle to recover the
original input lanes. The store version joins the tail of one result and
the head of the next to write an aligned vector. The final iteration
reads only the original input vector and writes the original destination
span.

The probe selects one runtime offset with `AS_SIMD_UNARY_SHIFTED_PHASE`
(default `1`). The complete spans must be in bounds and disjoint. Exact and
shifted aliases, short spans, and possible traps use the previous path.
The build checks that only the six single-input maps changed and compares
their writes at aliases, unaligned pointers, and memory boundaries.

At one-byte misalignment on M4 Max/Wago, aligned loads helped the four
wider-lane maps. Each row compares the same 1 MiB input within the
rotating capture.

| Map | Previous transform | Aligned loads | vs. previous | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| PCM magnitude | 35,935 MiB/s | 38,765 MiB/s | 1.08× | 1.55× |
| Floating-point gain | 35,735 MiB/s | 39,850 MiB/s | 1.12× | 1.59× |
| Floating-point bias | 35,816 MiB/s | 38,378 MiB/s | 1.07× | 1.56× |
| Complex conjugate | 35,238 MiB/s | 37,852 MiB/s | 1.07× | 1.53× |

The four-map geometric mean improved 3.8% at 64 KiB and 8.5% at 1 MiB.
The byte maps slowed with aligned loads. Aligning both loads and stores
reduced the six-map geometric mean by 2.4% at 1 MiB. The ARM64 Wago
speed profile selects aligned loads for the four measured operations when
both buffers have a one-byte phase. `AS_SIMD_UNARY_SHIFTED_STREAM=0`
restores the previous profile. The selected-build check compares the
generated inner loops with the measured option. The timing host was on
AC power with an active VM. [Raw timings and build manifest](results/arm64-wago-unary-shifted.tar.gz).

```sh
npm run build:transform
root=build/unary-shifted
export AS_SIMD_COHORT_DIR="$root/arm64"
export AS_SIMD_COHORT_ROUND_BYTES=8388608
export AS_SIMD_COHORT_ALTERNATIVES=shift-loads-wago,shift-stores-wago,shift-both-wago
node corpora/cohort/build-unary-pipeline.mjs shifted
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: shifted unary SIMD windows' -e 3m -- sh -eu -c '
  for phase in 0 1; do
    AS_SIMD_BUFFER_PHASE=$phase sh corpora/cohort/measure.sh arm64 build/twitter.min.json \
      "$1/results/phase-$phase" wago "$1/wago-build/wago" 65536 1048576
  done
' sh "$root"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE=$phase node corpora/cohort/report.mjs arm64 build/twitter.min.json \
    "$root/results/phase-$phase" wago 65536 1048576
done
```

Use `shifted-selected` instead of `shifted` to verify the default kernels.

### Reconstructing inputs for two-buffer maps

On ARM64 Wago, `AS_SIMD_BINARY_SHIFTED_STREAM=first-input`, `second-input`,
or `both-inputs` reconstructs the selected loads in eligible PCM mix,
PCM residual, luma blend, and bitwise difference loops. A reconstructed
input retains its last aligned vector across four-output groups. When
only one input is reconstructed, the other uses its original load next
to the computation. The selected inputs must start at the configured
`AS_SIMD_BINARY_SHIFTED_PHASE` (default `1`). The branch requires both
input spans to be in bounds and disjoint from the output. Aliased or
potentially trapping loops use the previous schedule.

On M4 Max with a one-byte offset in all three buffers, reconstructing
both inputs gave these rates in MiB/s of input. The capture used AC power
with an active background VM.

| Map | 64 KiB previous → both | 1 MiB previous → both | 1 MiB vs. plain SIMD |
| --- | ---: | ---: | ---: |
| PCM mix | 14,449 → 24,857 (1.72×) | 32,375 → 28,375 (0.88×) | 1.33× |
| PCM residual | 14,626 → 23,815 (1.63×) | 25,287 → 28,951 (1.14×) | 1.33× |
| Luma blend | 17,851 → 24,095 (1.35×) | 24,492 → 29,284 (1.20×) | 1.35× |
| Bitmap difference | 14,658 → 24,889 (1.70×) | 32,665 → 29,713 (0.91×) | 1.36× |

This capture led the ARM64 Wago speed profile to select reconstruction of
both inputs for PCM residual and luma blend when the output also starts at
phase one. The result-shuffle follow-up below updates that selection.
PCM mix and bitmap difference keep their previous defaults. The
experiment stayed within 2% of the previous schedule on aligned spans.
The selected build compares the two generated inner loops with the
measured `both-inputs` build. Set `AS_SIMD_BINARY_SHIFTED_STREAM=0` to
disable the rewrite. [Raw samples and build manifest](results/arm64-wago-binary-shifted.tar.gz).

Use the preceding timing commands with `root=build/binary-shifted`,
`AS_SIMD_COHORT_ALTERNATIVES=shift-first-input-wago,shift-second-input-wago,shift-both-inputs-wago`,
and `node corpora/cohort/build-unary-pipeline.mjs shifted-binary`.
Use `shifted-binary-selected` to verify the default kernels.

### Shuffling binary results after the lane operation

On ARM64 Wago, `AS_SIMD_BINARY_SHIFTED_STREAM=late-inputs` applies a
lane-local operation to two aligned inputs, keeps the previous aligned
result, and shuffles the results into the original output spans. This
uses four shuffles per four-vector group. Reconstructing both input
streams uses eight. The source buffers must share the configured byte
phase. The destination may have a different phase.

Byte average and bitmap difference accept any nonzero phase. PCM mix
and residual require a phase divisible by two. The whole-lane shift
commutes with these operations. An odd-byte shift would change which
bytes belong to each halfword. Potential memory traps and overlapping
destinations use the ordered fallback. The final vector uses the
original loads, which preserves exact-end behavior.

Build with `node corpora/cohort/build-unary-pipeline.mjs shifted-binary-late`
and set `AS_SIMD_COHORT_DIR` to the requested output directory. The build
checks the shuffle counts, overlapping spans, destination skew, cutoff
and group tails, and the output bytes before a trap. For phase 1 use
`AS_SIMD_COHORT_ALTERNATIVES=shift-early1-wago,shift-late1-wago`
with the timing and reporting commands above. For phase 2 use
`shift-early2-wago,shift-late2-wago` in the same variable.

At 1 MiB on M4 Max, the Wago rates were:

| Offset | Operation | No shift | Shift inputs | Shift results | Shift results vs. plain SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| 1 byte | Luma blend | 25,373 | 29,396 | 31,848 | 1.47× |
| 1 byte | Bitmap difference | 32,671 | 29,441 | 31,741 | 1.47× |
| 2 bytes | PCM mix | 31,870 | 29,034 | 31,130 | 1.48× |
| 2 bytes | PCM residual | 25,841 | 28,991 | 31,260 | 1.43× |
| 2 bytes | Luma blend | 25,883 | 29,889 | 31,991 | 1.45× |
| 2 bytes | Bitmap difference | 32,123 | 28,332 | 31,311 | 1.44× |

Rates are MiB/s of input. Wago now selects the result shuffle for luma
blend at phases one and two, and for PCM residual at phase two, when the
destination shares the input phase. These choices improved in both orders
at 64 KiB and 1 MiB against the previous schedule for that phase. PCM
residual at phase one keeps the input shuffles. PCM mix and bitmap
difference keep their previous defaults because their large-buffer
results favored the unshifted schedule. The build check for
`shifted-binary-selected` compares the inner loops with the measured
profiles. The host ran on AC with a busy background VM.
[Receipts, build manifest, and summaries](results/arm64-wago-binary-shift-late.tar.gz).

### Peeling binary maps to aligned interiors

The ARM64 Wago transform can run the first and last vectors at their
original addresses and move the intervening computation to aligned
addresses. The two inputs and output must share a nonzero phase that
preserves whole lanes. All three spans must be in bounds, and the
output must be disjoint from both inputs. The original edge vectors
may write some bytes a second time with identical values. The peeled
interior processes one fewer vector than the original span.

`AS_SIMD_BINARY_PEEL=pairs4` uses descending pairs in the interior.
`pipe4` and `pipe8` use pipelined groups. Mismatched phases, partial
overlaps, exact destination aliases, and possible traps use the prior
schedule. The build checks that the interior uses no shuffles and
compares all output bytes, including writes before memory traps.

Run `node corpora/cohort/build-unary-pipeline.mjs shifted-binary-peeled`
with the build directory set in `AS_SIMD_COHORT_DIR`. Use the timing and
reporting commands above with
`AS_SIMD_COHORT_ALTERNATIVES=binary-peel-pairs4-wago,binary-peel-pipe4-wago,binary-peel-pipe8-wago`.

On M4 Max Wago, the eight-vector pipeline gave these 1 MiB rates in
MiB/s of input. Ratios compare directly with same-source plain SIMD.

| Map | Two-byte phase, previous → peeled | Eight-byte phase, previous → peeled |
| --- | ---: | ---: |
| PCM mix | 32,425 → 34,333 (1.53×) | 33,357 → 34,121 (1.55×) |
| PCM residual | 32,098 → 34,122 (1.52×) | 26,803 → 33,602 (1.51×) |
| Luma blend | 32,005 → 33,883 (1.53×) | 26,074 → 33,666 (1.55×) |
| Bitmap difference | 30,842 → 33,664 (1.55×) | 32,880 → 34,387 (1.53×) |

At one byte, bitmap difference reached 25,379 MiB/s at 64 KiB
and 33,019 MiB/s at 1 MiB. At two bytes, 64 KiB residual and luma lost
3.6% and 2.0% against the previous defaults. The tuned profile uses the
eight-vector pipeline at an eight-byte phase for all four maps, at
one byte for bitmap difference, and at two bytes for PCM mix and
bitmap difference. At two bytes, residual and luma retain the previous
schedule below 1 MiB. Set `AS_SIMD_BINARY_PEEL=0` to disable peeling.

The capture ran on AC with a busy background VM and media analysis.
The rates are from the explicit pipeline variant. The
`shifted-binary-peel-selected` build verifies that the default emits the
same interior loops and that only the four eligible corpus functions
change. [Raw captures and replay summaries](results/arm64-wago-binary-shift-peel.tar.gz).

#### Independently aligned output buffers

Prefix an experimental schedule with `store-` to align the destination
without requiring the two input phases to match it. The input cursors
advance by the same byte count as the output cursor, preserving the
original lane boundaries. The existing whole-span bounds and overlap
checks still apply. An already aligned output or a shift that splits
lanes uses the prior schedule.

Build the shared-phase and destination-aligned eight-vector pipelines
with `node corpora/cohort/build-unary-pipeline.mjs shifted-binary-peeled-store`.
Use `AS_SIMD_COHORT_ALTERNATIVES=binary-peel-pipe8-$engine,binary-peel-store-pipe8-$engine`
for both `measure.sh` and `report.mjs` in this directory. Set
`AS_SIMD_BUFFER_PHASE` for the inputs and `AS_SIMD_OUTPUT_SKEW` for the
additional destination displacement. Input phase 0 and output skew 8
exercise the destination-aligned schedule on byte and halfword maps.
Input phase 2 and skew 0 exercise both schedules.

On M4, these geometric means cover PCM mix, PCM residual, luma blend,
and bitmap difference. Each cell compares `store-pipe8` with the
shared-phase `pipe8` build at 64 KiB and 1 MiB.

| Input → output phase | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 0 → 8 | 0.58× / 0.90× | 0.49× / 0.89× | 1.40× / 0.95× |
| 1 → 2 | 0.68× / 0.92× | 0.57× / 0.91× | 1.44× / 1.00× |
| 2 → 2 | 1.01× / 1.01× | 0.99× / 1.00× | 1.00× / 1.00× |
| 1 → 1 | 0.99× / 1.00× | 0.99× / 0.97× | 1.06× / 1.00× |

The JavaScript engines ran the two pipelines in both process orders.
Wago ran both alongside stock and handwritten SIMD. At 64 KiB, the
destination-aligned Wago rates were 23,595 MiB/s for phase 0 → 8 and
25,700 MiB/s for phase 1 → 2. Leave this schedule opt-in while the
Wago gains are limited to shorter spans and the JavaScript engines
lose throughput. [Raw samples and summaries](results/arm64-binary-peel-store.tar.gz).

`AS_SIMD_BINARY_PEEL=store-shuffle8` keeps both input loads at their
original positions and assembles each aligned store from two adjacent
SIMD results. The suffix is the destination's byte phase (1–15).
This variant keeps the first and last stores at their original
addresses and checks the entire span before reordering any loads.
Build phase 1 and phase 8 variants on all three engines with
`node corpora/cohort/build-unary-pipeline.mjs shifted-binary-store-shuffle`.

The M4 sweep compared the new stores with the shipping profiles at
64 KiB, 256 KiB, and 1 MiB. Each cell below lists the geometric means
for the four maps in that size order. V8 and JavaScriptCore ratios
divide two comparisons against the same control. Wago measured all
profiles together and verified their outputs against stock SIMD.

| Input → output phase | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 0 → 8 | 0.65× / 1.02× / 0.99× | 1.12× / 1.03× / 1.02× | 1.48× / 0.92× / 1.01× |
| 1 → 1 | 0.64× / 0.95× / 0.92× | 0.95× / 1.00× / 1.01× | 1.08× / 0.98× / 0.97× |
| 1 → 8 | 0.63× / 0.95× / 0.84× | 1.02× / 1.04× / 1.07× | 1.43× / 0.96× / 1.07× |

Wago PCM mix at 64 KiB and phase 0 → 8 reached 28,182 MiB/s, or
2.02× the shipping schedule, 1.33× stock SIMD, and 1.10× handwritten
SIMD. The Wago losses at 256 KiB and V8 losses at 64 KiB rule out
enabling the tested schedule across all sizes and runtimes.
[Raw samples, module hashes, and replay summaries](results/arm64-binary-store-shuffle.tar.gz).

To regenerate the stitched-store summaries, use the module build above
at the revision in the archive manifest. Set
`AS_SIMD_COHORT_ROUND_BYTES=8388608` and pass `65536 262144 1048576`
to both the timing and reporting scripts. The input phase and output
skew pairs are `0:8`, `1:0`, and `1:7`. For each pair and engine, set
`AS_SIMD_COHORT_ALTERNATIVES` to the four `binary-peel-*` profiles
in the manifest ending in that engine name, using `store-shuffle1` for
output phase 1 and `store-shuffle8` for output phase 8.

#### ARM64 V8 and JavaScriptCore

The same `AS_SIMD_BINARY_PEEL` choices can be tested on V8 and
JavaScriptCore. Both experiments retain the runtime's prior alignment
and ordinary stream schedules as fallbacks. The build checks that only
the four paired maps change and that each new interior has no shuffles.

Use `node corpora/cohort/build-unary-pipeline.mjs shifted-binary-peeled-js`
with `AS_SIMD_COHORT_DIR` set to the desired output. For each runtime,
set `AS_SIMD_COHORT_ALTERNATIVES` to
`binary-peel-pairs4-$engine,binary-peel-pipe4-$engine,binary-peel-pipe8-$engine`
and pass `v8` or `jsc` as the engine to the timing and reporting scripts.
Run each comparison at phases 0, 1, 2, and 8 in both process orders.

At 1 MiB on M4 Max V8, three combinations improved in both orders.
Rates below are input MiB/s from each direct pair against the
previous V8 profile.

| Map | Phase | Interior | Previous → peeled |
| --- | ---: | --- | ---: |
| PCM mix | 8 | Eight-vector pipeline | 31,856 → 34,717 (1.09×) |
| PCM residual | 2 | Four-vector pipeline | 30,382 → 32,563 (1.07×) |
| Luma blend | 8 | Four-vector descending pairs | 32,881 → 34,859 (1.06×) |

V8 selects those combinations starting at 1 MiB. At 64 KiB the same
three candidates reached only 0.73–0.77× the previous profile, so those
calls keep the previous schedule. JavaScriptCore keeps its existing
profile at all sizes. At 64 KiB, candidates whose peeled branch ran
reached 0.14–0.59× the JavaScriptCore control. At 1 MiB those same
cases reached 0.64–0.99×. The capture ran on AC with a background VM
and build activity.

Use the `shifted-binary-peel-js-selected` build to verify that the V8
default emits the measured interiors, and that JavaScriptCore's
default matches the control byte for byte.
[Raw timings, manifests, and summaries](results/arm64-js-binary-shift-peel.tar.gz).

### Bidirectional tiles for disjoint binary maps

`AS_SIMD_DISJOINT_TILES=reverse4` or `reverse8` processes full groups
from the end of the vector prefix to the beginning. This keeps the
three buffer bases fixed and counts the shared byte displacement down
to zero. `forward4` and `forward8` use the same tile body and guards
with a forward traversal. The transform requires at least 64 KiB and
proves that both input spans and the destination are in bounds and
that writes cannot affect either input. The ordinary path handles
overlap, potentially trapping accesses, and the remainder.

The build compares all exports with plain SIMD and verifies that only
the four paired maps change. Large-span checks compare the full memory
contents after normal calls and after traps, including partial tiles
and overlaps.

The M4 Max capture tried both module orders at 64 KiB and 1 MiB,
with aligned buffers and with all buffers offset by one byte. The
1 MiB ratios below are geometric means against each runtime's
current default across PCM mix, PCM residual, luma blend, and
bitmap difference. Each JavaScript schedule was paired separately
with the default. Wago rotated all seven profiles together.

| Runtime | Buffer phase | Forward 4 | Reverse 4 | Forward 8 | Reverse 8 |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 0.895× | 0.562× | 0.839× | 0.811× |
| JavaScriptCore | 0 | 0.995× | 0.329× | 0.939× | 0.855× |
| Wago | 0 | 0.994× | 0.418× | 0.972× | 0.828× |
| V8 | 1 | 0.754× | 0.396× | 0.711× | 0.753× |
| JavaScriptCore | 1 | 0.790× | 0.346× | 0.712× | 0.680× |
| Wago | 1 | 0.824× | 0.419× | 0.798× | 0.674× |

All runtime defaults remain as measured in the 24-program refresh.
The hashed baseline modules matched that capture. The tile candidates
were built from the worktree committed as `6e60b51c`. The build manifest
records the parent commit that was checked out during compilation.
[Receipts, module hashes, and per-program MiB/s](results/arm64-disjoint-tiles.tar.gz).

```sh
export AS_SIMD_COHORT_DIR=build/disjoint-tiles/arm64
atock -t test -- sh -eu -c '
  npm run build:transform
  node corpora/cohort/build-unary-pipeline.mjs disjoint-tiles
'
atock -t bench -d 'as-simd: bidirectional binary tiles' -e 30m -- sh -eu -c '
  export AS_SIMD_COHORT_ROUND_BYTES=8388608
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    out="build/disjoint-tiles/results/phase-$phase"
    for engine in v8 jsc wago; do
      export AS_SIMD_COHORT_ALTERNATIVES="tiles-forward4-$engine,tiles-reverse4-$engine,tiles-forward8-$engine,tiles-reverse8-$engine"
      sh corpora/cohort/measure.sh arm64 "$1" "$out" "$engine" "$2"
      node corpora/cohort/report.mjs arm64 "$1" "$out" "$engine" > "$out/$engine-summary.jsonl"
    done
  done
' sh build/twitter.min.json "$WAGO_STREAM_RUNNER"
```

### Aligning RAID parity updates on Wago

The parity loop XORs two inputs into the old destination. The
`AS_SIMD_TERNARY_PARITY_STREAM=peel8` schedule clips the original edge
vectors so each destination byte is updated exactly once. It then
processes the aligned interior in eight-vector groups. `peel4` uses
four-vector groups. These schedules require all three buffers to share
the same nonzero byte phase.

The `shift1`, `shift2`, and `shift8` schedules combine the two aligned
source vectors with XOR, shuffle the combined delta, and XOR it into
the original destination vector. The two sources must share the named
phase. This schedule also accepts a different destination phase. Both
approaches keep the prior path for short buffers, partially overlapping
spans, and potentially trapping accesses.

Build with `node corpora/cohort/build-unary-pipeline.mjs parity-stream`.
Use the cohort measurement and report commands with
`AS_SIMD_COHORT_ALTERNATIVES=parity-peel4-wago,parity-peel8-wago,parity-shift1-wago`
for phases zero and one. Substitute `parity-shift2-wago` or
`parity-shift8-wago` at the respective phase. The checks cover
nonzero initial destinations, exact aliases, shifted overlaps, tails,
and bytes written before traps.

The ARM64 Wago default uses eight-vector peeling at phases one, two,
and eight. At 1 MiB and above it selects four-vector peeling at phases
one and two. Set `AS_SIMD_TERNARY_PARITY_STREAM=0` to use the previous
schedule. The selected-build check compares both generated interiors
with the measured code and tests their output across the size cutoff.
Run it with `node corpora/cohort/build-unary-pipeline.mjs parity-stream-selected`.

On M4 Max, these selected variants improved in both process orders.
Rates are MiB/s of input and the ratios are against plain SIMD.

| Shared phase | 64 KiB, prior → peeled | 1 MiB, prior → peeled |
| --- | ---: | ---: |
| 1 byte | 20,169 → 25,004 (1.57×) | 21,825 → 26,310 (1.54×) |
| 2 bytes | 22,412 → 26,669 (1.56×) | 24,096 → 27,879 (1.53×) |
| 8 bytes | 22,340 → 26,728 (1.56×) | 22,768 → 26,107 (1.52×) |

The shifted-delta variants reached 1.32–1.36× plain SIMD on the larger
misaligned inputs. At phase zero, the prior schedule reached 1.41× at
1 MiB. The peeled paths do not activate there. The host ran on AC with
background VM and compilation activity.
[Raw captures and replay summaries](results/arm64-wago-parity-stream.tar.gz).

### AMD64 input lookahead for streaming maps

The lookahead schedule recognizes the ordinary SIMD loops for PCM
mix, PCM residual, luma blend, bitmap difference, and RAID parity.
`AS_SIMD_STREAM_LOOKAHEAD=late2` or `late4` reads the first input two
or four vectors ahead and leaves the other reads beside their
consumers. `all4` stages four vectors from every input. The span
guard checks bounds and forward aliasing before any reordered
access, and the final tile drains without loading a nonexistent
next tile. The build checks all 24 exports and tests short tails,
unaligned addresses, overlap, and partial writes before traps.

The table gives five-map geometric means against the current
automatic schedule on a Ryzen 5950X. Rates use 1 MiB of input per
call and combine both process orders. Phase 0 uses 64-byte
boundaries, and phase 1 starts each buffer one byte later.

| Runtime | Phase | First input two ahead | First input four ahead | All inputs four ahead |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0 | 1.008× | 1.014× | 0.944× |
| V8 | 1 | 0.998× | 0.991× | 0.572× |
| JavaScriptCore | 0 | 1.002× | 1.003× | 0.941× |
| JavaScriptCore | 1 | 1.007× | 0.964× | 0.511× |
| Wago | 0 | 0.899× | 0.959× | 0.837× |
| Wago | 1 | 0.823× | 0.902× | 0.614× |

V8's four-vector first-input schedule averaged 1.024× at aligned
64 KiB and reached 1.032× on aligned 1 MiB bitmap difference.
It is opt-in. The V8 native code for PCM mix and RAID parity
used separate loads and register arithmetic in all four
profiles. Four-vector first-input lookahead grew the optimized
PCM mix function from 4,504 to 5,364 bytes and RAID parity from
1,668 to 2,596 bytes.

The same paired sweep remeasured stock SIMD, handwritten SIMD,
and the default optimizer across all 24 kernels at 1 MiB.

| Runtime | Phase | Automatic MiB/s | vs. stock SIMD | vs. handwritten | ≥1.5× stock |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 0 | 35,635 | 1.98× | 1.71× | 11/24 |
| V8 | 1 | 33,009 | 2.01× | 1.71× | 12/24 |
| JavaScriptCore | 0 | 35,692 | 1.89× | 1.18× | 11/24 |
| JavaScriptCore | 1 | 33,327 | 1.86× | 1.19× | 11/24 |
| Wago | 0 | 29,134 | 2.13× | 1.16× | 21/24 |
| Wago | 1 | 25,631 | 2.59× | 1.15× | 24/24 |

The [capture](results/x64-stream-lookahead.tar.gz) contains both
input sizes, raw timings, the exact Wasm and V8 native code.
Reproduce on AMD64 with:

```sh
export AS_SIMD_COHORT_DIR=build/lookahead/x64 AS_SIMD_COHORT_SWAR=0
export AS_SIMD_COHORT_ROUND_BYTES=4194304
atock -t test -- sh -ec 'npm run build:transform; node corpora/cohort/build-lookahead.mjs'
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$AS_SIMD_COHORT_DIR/runner" corpora/stream-order/wago.go
git -C ../json-as show 4bbe5d86a339419289c652954e5c192b98e537f6:assembly/__benches__/payloads/twitter.min.json > "$AS_SIMD_COHORT_DIR/input.json"
atock -t bench -d 'as-simd: stream load lookahead' -e 2m -- taskset -c 2 sh -ec '
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    for engine in v8 jsc wago; do
      export AS_SIMD_COHORT_ALTERNATIVES="late2-$engine,late4-$engine,all4-$engine"
      sh corpora/cohort/measure.sh x64 "$1/input.json" "$1/phase-$phase" "$engine" "$1/runner/wago"
      node corpora/cohort/report.mjs x64 "$1/input.json" "$1/phase-$phase" "$engine" > "$1/phase-$phase/$engine-summary.jsonl"
    done
  done
' sh "$AS_SIMD_COHORT_DIR"
```

For native V8 inspection, use Node's `--no-liftoff --print-wasm-code
--print-wasm-code-function-index=N` flags and call the selected
export once. In the captured modules, PCM mix is function 33 and
RAID parity is function 31.

### Uniform bitmap masks and selection streams

The [uniform-mask corpus](../uniform-mask-streams/README.md) isolates
bitmap intersection, selection, and lane arithmetic on zero, one,
and dense mask runs. The AMD64 V8 and JavaScriptCore speed profiles
use its outlined SIMD helper for four supported maps at 1 MiB and
above. The corpus records the inline and outlined comparisons
against stock SIMD and the prior optimizer.

### December 17 deployment audit

All 24 programs passed the reference checks for the ARM64 and AMD64
profiles. The audit matched current Wasm and input hashes to archived
timings for 15 of 18 host, runtime, and placement groups. The other
three groups, the Ryzen SIMD-free runs, were measured again. Rates
below are 24-program geometric means at 1 MiB. Native results show
64-byte-aligned and one-byte-offset inputs in that order. SIMD-free
results use aligned input.

| Host | Runtime | Optimized native MiB/s | vs. stock SIMD | vs. handwritten SIMD | Programs at ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 | V8 | 48,450 / 46,532 | 2.50× / 2.47× | 1.88× / 2.01× | 11 / 11 |
| M4 | JavaScriptCore | 48,951 / 47,841 | 2.65× / 2.65× | 1.80× / 1.78× | 11 / 11 |
| M4 | Wago | 44,765 / 40,653 | 3.21× / 2.96× | 1.57× / 1.46× | 23 / 21 |
| Ryzen 5950X | V8 | 36,562 / 31,413 | 2.05× / 2.06× | 1.76× / 1.72× | 14 / 15 |
| Ryzen 5950X | JavaScriptCore | 34,754 / 32,610 | 1.94× / 1.92× | 1.18× / 1.17× | 11 / 11 |
| Ryzen 5950X | Wago | 28,332 / 24,543 | 2.15× / 2.61× | 1.17× / 1.15× | 22 / 24 |

| Host | Runtime | SIMD-free optimized MiB/s | vs. direct polyfill | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: |
| M4 | V8 | 16,738 | 144.25× | 0.86× |
| M4 | JavaScriptCore | 17,352 | 124.09× | 0.92× |
| M4 | Wago | 11,239 | 120.75× | 0.84× |
| Ryzen 5950X | V8 | 7,027 | 91.50× | 0.45× |
| Ryzen 5950X | JavaScriptCore | 7,780 | 89.41× | 0.46× |
| Ryzen 5950X | Wago | 4,190 | 70.71× | 0.66× |

Use `plan-refresh.mjs` with the rebuilt modules, pinned Twitter fixture,
and the captures from this audit. The archives contain both input
sizes and both process orders.
[M4 native](results/deployment/f243b126/arm64),
[M4 Wago and SIMD-free](results/deployment/1d3b0e0d/arm64),
[Ryzen V8 and JavaScriptCore native](results/deployment/ryzen-js-34fd3619/x64),
[Ryzen Wago native](results/deployment/f243b126/x64),
[Ryzen SIMD-free](results/deployment/ryzen-swar-05335728/x64).

### December 19 exact-current replay

At optimizer revision `2fe11f45`, the ARM64 and AMD64 deployment builds
passed the 24-program output checker. The raw-sample verifier matched 16
of the 18 deployment groups to the captures above by exact Wasm and input
hash. The M4 SIMD-free V8 and JavaScriptCore modules had changed, so they
were measured again in both module orders. The final replay verified all
18 groups; no current group still needs a measurement. These are the two
new 24-program geometric means:

| M4 runtime | Input | Optimized SIMD-free MiB/s | vs. stock SIMD | vs. direct polyfill |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 16,783 | 0.83× | 151.86× |
| V8 | 1 MiB | 16,985 | 0.88× | 147.44× |
| JavaScriptCore | 64 KiB | 16,384 | 0.86× | 128.82× |
| JavaScriptCore | 1 MiB | 16,858 | 0.90× | 124.58× |

[Raw paired samples, host snapshots, module hashes, and verified summaries](results/deployment/2fe11f45/arm64)
are archived together. Pass that capture first to `plan-refresh.mjs` with
the five earlier captures linked above to replay the 18-group continuity
check. The new measurements cover the aligned SIMD-free track only; all
native rates in the December 17 table are exact-module reuses.

## Portable default on M4 Max and Ryzen 5950X

AssemblyScript 0.28.21 built the default SIMD module, the optimized
SIMD-free module, and three controls at `a4c3319a`. Neither build used a
target or engine hint. All five Wasm files were byte-identical across
the two hosts. The controls were stock SIMD, handwritten SIMD compiled
without the transform, and the direct SIMD-free polyfill.

The native runs used 8 MiB per round and both module orders. Phase 0
uses 64-byte-aligned buffers and phase 1 offsets each buffer by a byte.
Rates are geometric means over 24 programs at 1 MiB. The archives also
include 64 KiB results. Both hosts ran Node 26.4.0, Bun 1.4.0, and
Wago `227dfd64`. The Ryzen run pinned logical CPU 2.

| Host | Runtime | Default SIMD MiB/s, phase 0 / 1 | vs. stock SIMD | vs. handwritten SIMD | Programs at ≥1.5× stock |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 29,658 / 26,942 | 1.52× / 1.44× | 1.14× / 1.17× | 11 / 11 |
| M4 Max | JavaScriptCore | 28,437 / 27,659 | 1.57× / 1.55× | 1.02× / 1.03× | 11 / 10 |
| M4 Max | Wago | 30,376 / 30,333 | 2.20× / 2.21× | 1.08× / 1.08× | 11 / 11 |
| Ryzen 5950X | V8 | 33,361 / 30,395 | 1.82× / 1.84× | 1.59× / 1.54× | 13 / 13 |
| Ryzen 5950X | JavaScriptCore | 32,137 / 29,952 | 1.78× / 1.70× | 1.05× / 1.08× | 13 / 11 |
| Ryzen 5950X | Wago | 24,251 / 19,156 | 1.90× / 2.05× | 1.06× / 0.92× | 18 / 18 |

The separate SIMD-free runs used aligned buffers and 1 MiB per round.
Stock SIMD ratios use the corresponding short paired rounds.

| Host | Runtime | Optimized SWAR MiB/s | vs. direct polyfill | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 11,253 | 98.30× | 0.59× |
| M4 Max | JavaScriptCore | 11,704 | 84.48× | 0.64× |
| M4 Max | Wago | 8,916 | 95.85× | 0.68× |
| Ryzen 5950X | V8 | 5,735 | 74.02× | 0.38× |
| Ryzen 5950X | JavaScriptCore | 6,960 | 146.47× | 0.40× |
| Ryzen 5950X | Wago | 3,705 | 115.36× | 0.50× |

On M4 V8 at phase 1, four simple buffer maps ran at 0.74–0.75× stock
SIMD. On Ryzen Wago at phase 1, the cohort ran at 0.92× handwritten
SIMD. Three-tap byte morphology was the largest optimized SWAR
shortfall on all six host and runtime pairs, at 0.08–0.29× stock SIMD.

The checks compared results and memory across all 24 programs, block
tails, unaligned pointers, and overlapping spans. V8 and JavaScriptCore
on Ryzen also matched the trap and partial-write tests at the end of
linear memory. Both fallback modules validated with SIMD and relaxed
SIMD disabled. Replaying the tuned deployment audit at this revision
also matched all 18 published host, placement, runtime, and track
groups byte for byte.

[M4 manifest and raw samples](results/deployment/default-a4c3319a/arm64) ·
[Ryzen manifest and raw samples](results/deployment/default-a4c3319a/x64).

With AssemblyScript 0.28.21 installed, rebuild and replay the archives
using the pinned Twitter fixture. The verifier recomputes the tables
from the paired samples and checks the generated Wasm hashes.

```sh
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
for arch in arm64 x64; do
  archive="corpora/cohort/results/deployment/default-a4c3319a/$arch"
  atock -t test -- node corpora/cohort/verify-current.mjs --capture="$archive" build/twitter.min.json
done
```

For a new timing capture, build `corpora/cohort/build.mjs` with
`AS_SIMD_COHORT_PORTABLE=1` and `AS_SIMD_COHORT_SWAR=1`. Keep
`AS_SIMD_COHORT_PORTABLE=1` for `measure-deployment.sh` and
`archive-deployment.sh`. Cross-built AMD64 modules and the Wago
runner can be staged together and timed on the Ryzen host.

#### Portable buffer-map unroll width screen

At `d4cd4d8b`, a focused ARM64 screen compiled the 13 ordinary SIMD
functions in `corpora/applications/buffers.ts` as stock SIMD, the
targetless default, and the same transform with
`AS_SIMD_UNROLL_FACTOR=2`. V8 and JavaScriptCore checked exact output
for each module before timing 1 MiB buffers in both process orders.
The ratios below compare the transform with stock SIMD; phase 1 puts
each buffer one byte past a 64-byte boundary.

| Runtime | Phase | Current default | Two-way unroll |
| --- | ---: | ---: | ---: |
| V8 | 0 | 0.937× | 0.936× |
| V8 | 1 | 0.857× | 0.861× |
| JavaScriptCore | 0 | 1.074× | 1.008× |
| JavaScriptCore | 1 | 1.029× | 1.034× |

These are equal-weight geometric means over the 13 functions. The
seven simple maps that lost about 25% on misaligned M4 V8 in the
full portable deployment audit did not improve with the shorter
unroll. This leaves the current default in place. The targetless
Wasm also runs on AMD64, where the archived one-byte-offset audit
shows the existing unroll winning on these maps.

The [receipt archive](results/portable-unroll2-arm64.tar.gz) contains
the three Wasm modules, host snapshots, raw samples, and the summary;
its SHA-256 is `fa8b42c70845d67e7c9b7f09c47a75d5349f13cd4b4653b6cda4e272bad186e1`.
To replay it, extract the archive into a directory, supply the pinned
Twitter fixture described above, and run
`node corpora/cohort/report-portable-unroll.mjs DIRECTORY INPUT.json`.
The reporter checks input and module hashes, exact buffer placement,
sample medians, and both module orders.

#### Alignment gate for portable single-input maps

An ARM64 V8 screen tested a runtime gate on the four-vector bulk loop
for the seven light single-input maps. The bulk loop runs only when both
input and output pointers are 16-byte aligned; the original ordered
loop handles other placements. The gate was applied to the portable
Wasm above without changing its arithmetic or tail. The benchmark
checked output bytes, including guard bytes, against stock SIMD before
timing. Each entry is the geometric mean across those seven maps,
relative to stock SIMD in the same process.

| Host and runtime | Size | Placement | Portable | Alignment gate |
| --- | ---: | --- | ---: | ---: |
| M4 Max V8 | 1 MiB | aligned | 0.846× | 0.839× |
| M4 Max V8 | 1 MiB | +1 byte | 0.704× | 1.030× |
| M4 Max JavaScriptCore | 1 MiB | +1 byte | 1.035× | 0.997× |
| Ryzen 5950X V8 | 1 MiB | +1 byte | 1.341× | 1.126× |
| M4 Max V8 | 64 KiB | +1 byte | 0.988× | 1.025× |
| M4 Max JavaScriptCore | 64 KiB | +1 byte | 1.236× | 0.999× |

The gate fixes the large misaligned M4 V8 loss, but harms the other
measured runtime and host pairs at that placement. The portable default
therefore keeps its current loop. The ARM64 V8 tuned profile already
uses a compact loop above 256 KiB; this experiment does not replace
that profile. This screen tested these seven functions, not the full
24-program cohort or alias and trap cases.

The [8 KiB receipt archive](results/portable-alignment-gate-arm64-amd64.tar.gz)
contains stock, portable, and gated Wasm, the source and gated WAT,
the benchmark script, and per-function rates for Node 26.4.0 on both
hosts and Bun 1.4.0 on the Mac. Its SHA-256 is
`cc46eee7deeae350e9f5fea4763a2d7ae69aa4a8b436808d9db0db97ea0705d1`.
Extract it to one directory, then run `node measure.mjs` or
`bun measure.mjs` for 1 MiB, or set `AS_SIMD_BLOCKS=4096`
and `AS_SIMD_REPETITIONS=2048` for 64 KiB. The two WAT files show
the exact extra entry condition; `wasm-tools parse aligned.wat`
recreates the gated module.

### Portable scalar FP streams

The SIMD-free default now lowers FP32 gain and bias, two-input
subtraction, and multiply-then-add maps to typed scalar memory.
It processes groups of four vectors, storing a complete 16-byte
result before starting the next vector. The transform checks span
bounds and forward overlap before grouping. Its ordered tail
preserves exact aliases, shifted overlap, and writes before traps.

This also removes the temporary vectors in a mixer that names the
product before adding the second input. Each FP32 multiply still
rounds before the add. Checks covered finite values, signed zero,
subnormals, NaNs, and inputs that distinguish separate rounding from
fused multiply-add. Both hosts ran identical Wasm compiled without
engine or architecture hints.

The 1 MiB results below span aligned and one-byte-offset buffers.
Rates are input MiB/s measured against stock SIMD. Speedups over the
prior SIMD-free default come from separate paired comparisons.

| Host | Runtime | Input MiB/s across four kernels | Gain, bias, and difference vs. prior | Mixer vs. prior | Four kernels vs. stock SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 14,341–23,958 | 1.58–1.88× | 122–126× | 0.40–0.44× |
| M4 Max | JavaScriptCore | 14,595–23,754 | 1.34–2.59× | 106× | 0.32–0.45× |
| M4 Max | Wago | 8,819–12,619 | 1.22–1.29× | 91–93× | 0.41–0.46× |
| Ryzen 5950X | V8 | 11,547–16,332 | 2.35–2.51× | 166–182× | 0.49–0.71× |
| Ryzen 5950X | JavaScriptCore | 12,056–17,179 | 1.64–2.18× | 132–144× | 0.50–0.58× |
| Ryzen 5950X | Wago | 6,822–15,051 | 2.44–2.69× | 123–208× | 0.68–1.36× |

The capture also compares loading a whole group before storing it,
storing each computed scalar immediately, and using packed 64-bit
memory with scalar FP arithmetic. Packed memory led for gain and
bias on M4 Wago. Vector-sized staging improved all four kernels at
both measured sizes on all six host and runtime pairs. The default
matches the staged Wasm byte for byte. In the existing 24-program
corpus, only gain and bias changed, both in the SIMD-free build.
[Wasm, input, and paired samples](results/portable-fp-streams-capture.tar.gz).

```sh
export AS_SIMD_PORTABLE_FP_CAPTURE=1
root=build/portable-fp-streams
atock -t build -- npm run build:transform
atock -t build -- sh corpora/cohort/amd64-streams.sh build
atock -t test -- sh corpora/cohort/amd64-streams.sh verify
atock -t bench -d 'as-simd: portable scalar FP schedules' -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$1/phase-$phase" \
      sh corpora/cohort/amd64-streams.sh measure
  done
' sh "$root"
for phase in 0 1; do
  node corpora/cohort/report-amd64-streams.mjs "$root/phase-$phase" "$root" "$phase"
done
```

For Ryzen measurements, stage the same Wasm and input with the
cross-built `runner-amd64/wago` in place of `runner/wago`.
To replay the archived samples, pass the extracted
`arm64-phase-0`, `arm64-phase-1`, `x64-phase-0`, or `x64-phase-1`
directory to the report, using the extracted root for the module
argument. Set `AS_SIMD_WORD_FLOAT_STREAM=0` and
`AS_SIMD_WORD_FLOAT_BINARY_STREAM=0` to restore the prior lowering.

### Portable unary SWAR maps

The SIMD-free default groups eight vectors for eligible single-input
integer magnitude, constant unsigned saturating arithmetic, and
constant comparisons. Once it has checked the spans and forward
overlap, it loads, computes, and stores one 64-bit word at a time.
This reduces the number of live values within the unrolled group.
The ordered tail reads both halves before storing either one and
checks the high destination half first to preserve vector-store traps.

The capture compiled the same AssemblyScript SIMD source for both
hosts, without an architecture or engine hint. It compared the previous
fallback with four-vector groups that keep the original tail, four-vector
groups with an ordered tail, and four- and eight-vector groups that
retire one word at a time. The eight-vector schedule improved every
measured brightness, magnitude, and threshold case at 64 KiB and 1 MiB
on both buffer placements. Both four-vector schedules that load a whole
group before storing fell below the prior fallback in some Ryzen
JavaScriptCore cases. M4 Wago favored the four-vector ordered schedule
for magnitude and threshold in the 1 MiB runs.

The selected 1 MiB ranges are input MiB/s against stock SIMD, with ratios
across all three maps and both buffer placements.

| Host | Runtime | Input MiB/s | vs. prior SIMD-free fallback | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 22,061–29,412 | 1.42–1.82× | 0.40–0.54× |
| M4 Max | JavaScriptCore | 23,169–30,715 | 1.35–3.22× | 0.42–0.56× |
| M4 Max | Wago | 13,494–16,314 | 1.25–1.37× | 0.50–0.60× |
| Ryzen 5950X | V8 | 9,328–13,371 | 1.31–2.01× | 0.38–0.48× |
| Ryzen 5950X | JavaScriptCore | 10,888–14,096 | 1.15–1.59× | 0.36–0.46× |
| Ryzen 5950X | Wago | 6,864–9,715 | 1.25–1.47× | 0.39–0.89× |

The default matches the measured eight-vector build byte for byte.
Checks covered overlapping buffers, unaligned spans, and writes
before trapping loads and stores. In the existing 24-program cohort,
only brightness, magnitude, and threshold changed in the SIMD-free
build. The shared-memory build was byte-identical before and after, and
the rebuilt floating-point stream fixture matched its archived Wasm.
[Exact modules, input, and paired samples](results/portable-unary-maps-capture.tar.gz).

To rebuild or measure, run the commands in the portable scalar FP
section with `AS_SIMD_PORTABLE_UNARY_CAPTURE=1` in place of
`AS_SIMD_PORTABLE_FP_CAPTURE=1` and
`root=build/portable-unary-maps`. Archive replay uses the same report
command and the corresponding phase directory. Set
`AS_SIMD_WORD_UNARY_STREAM=0` to restore the prior lowering.

### Portable binary SWAR cursor maps

The SIMD-free default now uses fixed source displacements and one
advancing destination cursor for two-input AND-NOT, wrapping halfword
subtraction, and in-place XOR across three inputs. It loads, computes,
and stores one 64-bit result at a time. The matcher also follows named
vector loads and intermediates that are used exactly once. Full-span
bounds and forward-overlap checks guard the fast loop. The ordered
tail captures the original inputs before it stores either output word.

The focused capture compares the previous fallback with the new
word-at-a-time schedule, a two-vector tile, and forward and end-relative
cursor schedules. The default reproduces the three selected bodies
from the word-at-a-time variant without architecture or engine hints.
The table covers aligned and one-byte-offset inputs at 1 MiB. Rates
are input MiB/s from the stock SIMD pairs.

| Host | Runtime | Input MiB/s across three maps | Bitmap and residual vs. prior SWAR | Named parity vs. prior SWAR |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 13,711–25,573 | 1.49–1.90× | 101–123× |
| M4 Max | JavaScriptCore | 14,848–27,992 | 1.24–1.38× | 84–92× |
| M4 Max | Wago | 12,556–17,860 | 1.08–1.21× | 108–120× |
| Ryzen 5950X | V8 | 10,289–16,920 | 1.37–1.79× | 186–213× |
| Ryzen 5950X | JavaScriptCore | 8,241–20,198 | 1.14–1.60× | 170–199× |
| Ryzen 5950X | Wago | 6,452–11,440 | 1.59–2.22× | 161–207× |

The named parity fallback called the allocator inside the loop.
The selected loop performs the same XORs directly on packed words and
makes no calls. In the 24-program corpus the existing parity expression
already avoided allocating, and reached 0.98–1.73× prior SWAR at 1 MiB.
Rounded byte average keeps its prior schedule. Every cursor variant
slowed that map on at least one runtime.

The full SIMD-free cohort improved by 0.3–6.1% at 1 MiB across the six
host and runtime pairs and both placements. Its geometric mean reached
0.45–0.82× stock SIMD. The three selected loops and incidental scratch
cleanup in PCM mixing were the only changes after accounting for
renumbered Wasm IDs. The PCM mix rate ranged from 0.97–1.15× prior
SWAR at 1 MiB. Shared-memory builds matched the prior module byte for
byte. Both captures checked exact results. The build also checked
shifted and exact aliases, block tails, unaligned addresses, and
bytes written before traps.
[Wasm, input, and paired samples for both captures](results/portable-binary-maps-capture.tar.gz).

```sh
arch=arm64
root=build/portable-binary-maps
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/binary-twitter.json
atock -t build -- npm run build:transform
atock -t build -- sh corpora/cohort/portable-binary.sh build build/binary-twitter.json
atock -t test -- sh corpora/cohort/portable-binary.sh verify
atock -t test -- sh corpora/cohort/portable-binary.sh cohort-build "$arch"
atock -t bench -d 'as-simd: portable binary SWAR' -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$1/$2-phase-$phase" \
      sh corpora/cohort/portable-binary.sh measure
  done
  sh corpora/cohort/portable-binary.sh cohort-measure "$2" "$1/cohort/$2-results"
' sh "$root" "$arch"
for phase in 0 1; do
  node corpora/cohort/report-portable-binary.mjs "$root/$arch-phase-$phase" "$root" "$phase"
done
```

For AMD64, stage the same modules with the `x64` cohort manifest and
`runner-amd64/wago` in place of `runner/wago`. To replay the full-cohort
archive with `corpora/cohort/report.mjs`, point `AS_SIMD_COHORT_DIR` at
the extracted `cohort/$arch` directory. Set `AS_SIMD_COHORT_PORTABLE=1`,
`AS_SIMD_COHORT_SWAR=0`, `AS_SIMD_COHORT_ALTERNATIVES=control` and
`AS_SIMD_COHORT_ROUND_BYTES=4194304` along with the recorded buffer
phase. The `portable` and `control` modules in that manifest are the
current and previous SIMD-free builds. Set `AS_SIMD_WORD_CURSOR_MAPS=0`
to restore the previous lowering.

### Refreshed portable SIMD-free comparisons

The aligned SIMD-free captures at `d44699f3` compare the portable
fallback with the direct polyfill, stock SIMD, and handwritten SIMD.
Both hosts used the same Wasm and the same input fixture. The table
reports 1 MiB geometric means across all 24 programs. The receipts
also include 64 KiB and both module orders.

| Host | Runtime | Optimized SWAR MiB/s | vs. direct polyfill | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 13,420 | 117.26× | 0.70× | 0.54× |
| M4 Max | JavaScriptCore | 12,003 | 88.93× | 0.63× | 0.41× |
| M4 Max | Wago | 9,153 | 102.97× | 0.72× | 0.36× |
| Ryzen 5950X | V8 | 5,821 | 148.02× | 0.45× | 0.38× |
| Ryzen 5950X | JavaScriptCore | 5,581 | 122.92× | 0.46× | 0.31× |
| Ryzen 5950X | Wago | 3,971 | 125.21× | 0.68× | 0.59× |

[M4 Max capture](results/deployment/portable-swar-d44699f3/arm64) ·
[Ryzen capture](results/deployment/portable-swar-d44699f3/x64).

Use the portable deployment build above and set
`AS_SIMD_COHORT_NATIVE_ENGINES=` for the measure and archive commands
to capture just this track. Use the pinned Twitter fixture and Wago
`227dfd64`. Pass the two new capture directories alongside
`default-a4c3319a` to `plan-refresh.mjs` to verify the portable native
and SIMD-free tracks against a current rebuild.
