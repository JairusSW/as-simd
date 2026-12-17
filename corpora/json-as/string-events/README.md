# Exact JSON string-event scanning

The Classic cursor scanner searches UTF-16 for a quote, a backslash, or
a code unit below U+0020. The `pair` schedule narrows the discard
scanner's first two vectors to bytes and classifies them together.
Signed saturation preserves ASCII and sends every other value to a byte
outside the event set. The `tail` schedule replaces the 16-byte loop's
vector comparison with two packed GP checks. It reads both words before
looking at their flags, preserving the original load's trap boundary.
`both` enables the two changes together.
[WebAssembly signed narrowing](https://webassembly.github.io/spec/core/exec/numerics.html#op-narrow).

Set `AS_SIMD_JSON_STRING_EVENTS` to `pair`, `tail`, or `both` to try a
schedule. The transform checks the upstream scanner's syntax tree
before changing it. The check covers all UTF-16 code units at every
position in 8-, 16-, and 32-unit spans, as well as traps on overstated
memory spans. The pinned Classic modules use json-as `05a114f0`.
The scanner also passed this check at json-as `4bbe5d86`.

## Complete Classic models on M4 Max

GitHub Events, Poet, and both Twitter layouts completed in V8,
JavaScriptCore, and Wago. This includes the same upstream plain SIMD
build, the existing as-simd optimizer, and all three experimental
schedules. The table gives geometric means of direct paired results
for the GP tail schedule across the four layouts.

| Runtime | Parse vs upstream | Validate vs upstream | Parse vs as-simd | Validate vs as-simd |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.97× | 1.04× | 1.00× | 1.02× |
| JavaScriptCore | 0.96× | 0.95× | 1.01× | 0.97× |
| Wago | 0.99× | 1.02× | 0.99× | 1.02× |

GitHub Events validation reached 4,657 MiB/s on V8 and 3,650 MiB/s
on Wago, improving 13.2% and 9.0% over upstream. Poet validation with
the same schedule fell to 0.90× on V8 and 0.82× on JavaScriptCore.
The paired-entry schedule reduced aggregate validation throughput on
all three runtimes. All three schedules remain opt-in.

Wago used the alternate code generation settings below. The host
ran on AC power with background virtualization and Docker activity.
[Raw samples and per-layout results](results/arm64).

## Reproduce

Prepare the [Classic source and typed fixtures](../classic#reproduction)
first. The build creates fresh native, matched as-simd, and scheduled
binaries with the same compiler options. It checks the optimizer's
diagnostics to verify that the cursor rule applied. The timing runner
checks the full typed models and exact serialized output before timing
parse, serialize, and validate separately.

```sh
npm run build:transform
node corpora/json-as/string-events/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=1
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/wago-build
out=build/json-classic/string-events/results
sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/json-as/window-scan/wago.go "$revision"
AS_SIMD_FIRST_LANE_JOBS=3 sh corpora/json-as/first-lane/run.sh build
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: Classic JSON string events' -- \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

## Exact scanning for in-bounds long strings

The `exact` experiment classifies non-ASCII UTF-16 lanes with signed
narrowing and an unsigned control-character comparison throughout the
discard scanner's long loop. This avoids exiting the SIMD loop on
conservative non-ASCII matches. The transform checks the declared end
against linear memory before taking that path. An overstated span keeps
the upstream loop, including its load and trap order. The first pair of
loads and the owned-string scan use the upstream schedules.

All 16 Classic layouts completed with the exact schedule and its matched
as-simd control. Geometric-mean throughput ratios on M4 Max were:

| Runtime | Typed parse | Owned serialize | Validate |
| --- | ---: | ---: | ---: |
| V8 | 0.986× | 1.004× | 0.967× |
| JavaScriptCore | 0.997× | 1.001× | 0.964× |
| Wago | 1.009× | 0.998× | 0.986× |

V8 validation gained 12.8% on minified Poet and lost 20.0% on minified
GSOC 2018. Both timings agreed on the direction of each change.
The transform keeps this schedule opt-in. The host ran on AC with
background virtualization and wasm.fyi activity. Wago used the same
alternate code generation as in the full Classic comparison above.
[Full Classic receipts and rates](results/exact-arm64.tar.gz).

```sh
npm run build:transform
node corpora/json-as/string-events/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=exact
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/exact-wago
out=build/json-classic/string-events-exact/results
sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/json-as/window-scan/wago.go "$revision"
python3 ~/benchmark-lock.py --wait --planned-minutes 20 --owner 'as-simd: full Classic exact JSON string scans' -- sh -eu -c '
  AS_SIMD_FIRST_LANE_JOBS=4 sh corpora/json-as/first-lane/run.sh build
  sh corpora/json-as/first-lane/run.sh measure "$1" "$2" "$3"
' sh "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

For archive replay, add `--matched-only` to the report command. The
archive preserves a truncated V8 plain-versus-control OTFCC receipt.
Every exact-versus-control pair contains all three phases.

### Resuming after an event-free tail block

The `resume` experiment keeps the upstream entry and long loops.
After the ordered 16-byte tail advances past a block without a string
event, it can resume 32-byte exact classification when at least 64
bytes of the supplied span remain and the end fits in linear memory.
An event in the first tail block returns before the resume check.
The owned-string path keeps its original schedule.

Four minified Classic layouts were selected for this comparison.
Validation throughput below is in MiB/s, with ratios over the matched
as-simd control. Both JavaScript timing orders agreed on the direction
of the Poet and Twitter changes.

| Layout | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Poet | 8,047 (1.231×) | 8,667 (1.078×) | 7,117 (1.088×) |
| GSOC 2018 | 6,432 (0.982×) | 6,273 (0.961×) | 5,350 (0.993×) |
| GitHub Events | 4,051 (0.958×) | 4,351 (0.942×) | 3,191 (0.994×) |
| Twitter | 3,441 (0.944×) | 3,657 (0.956×) | 2,849 (0.985×) |

The resume schedule remains opt-in. The archive includes both orders,
host snapshots, and a separate replacement for the incomplete OTFCC
receipt above. To replay the full `exact` report, extract that archive
and replace its `otfcc.min-v8-native-control-forward.jsonl` with the
supplemental receipt from this one.
[Resume samples and supplemental OTFCC receipt](results/resume-arm64.tar.gz).

```sh
npm run build:transform
node corpora/json-as/string-events/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=resume
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/exact-wago
out=build/json-classic/string-events-resume/results
AS_SIMD_FIRST_LANE_JOBS=3 sh corpora/json-as/first-lane/run.sh build
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: gated Classic string resume' -- \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

## Exact events in the long discard scan

The stock discard scanner leaves its 32-byte SIMD loop on either an
actual JSON string event or a UTF-16 code unit that narrowed to a
negative byte. The `long` schedule keeps the stock early test and
filters the negative candidates only when that test hits. A confirmed
quote, backslash, or control character can return directly from the
already loaded vectors. If the hit consisted only of negative bytes,
the packed loop resumes when the declared span fits in memory. The
stock 16-byte fallback handles overstated spans, where a later paired
load could otherwise trap before the next event. `long-gp` extracts
the exact mask as two 64-bit words instead of taking a byte bitmask.

The `long` corpus mode builds the same nine upstream Classic models
as the original comparison and runs all 16 layouts using matched
compiler settings. Each JavaScript run checks the upstream Python
model projection and compares exact serialized output. Wago uses the
alternate code-generation settings that also support Twitter and
Lottie in the upstream control.

All 16 layouts completed on each runtime. The table gives geometric
mean ratios against the preceding as-simd profile on M4 Max. Wago ran
all four modules in the same process and both module orders.

| Schedule | Runtime | Typed parse | Owned serialize | Validate |
| --- | --- | ---: | ---: | ---: |
| `long` | V8 | 0.994× | 1.002× | 0.997× |
| `long` | JavaScriptCore | 1.005× | 1.003× | 0.962× |
| `long` | Wago | 1.001× | 1.006× | 0.956× |
| `long-gp` | V8 | 0.998× | 1.005× | 1.023× |
| `long-gp` | JavaScriptCore | 0.988× | 1.004× | 1.014× |
| `long-gp` | Wago | 1.003× | 1.010× | 0.992× |

On V8, `long-gp` raised pretty Poet validation from 6,074 to 7,533
MiB/s in the paired comparison and lowered minified Lottie validation
from 1,789 to 1,715 MiB/s. The plain `long` variant lost 9–13% on
minified GitHub Events validation across the three engines. Both
schedules remain opt-in. The build checked json-as `05a114f0` with
AssemblyScript 0.28.20 and wasm-opt 130. The scanner also passed the
exhaustive event and trap oracle on json-as main `4bbe5d86`. Host
snapshots and complete input and module hashes are included in the
capture.
[Full Classic receipts and rates](results/long-arm64.tar.gz).

```sh
npm run build:transform
node corpora/json-as/string-events/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=long
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/long-wago
out=build/json-classic/string-events-long/results
python3 ~/benchmark-lock.py --wait --planned-minutes 20 --owner 'as-simd: full Classic JSON string scan' -- sh -eu -c '
  AS_SIMD_FIRST_LANE_JOBS=4 sh corpora/json-as/first-lane/run.sh build
  sh corpora/json-as/digit-runs/build-wago.sh "$1" corpora/json-as/window-scan/wago.go "$2"
  sh corpora/json-as/first-lane/run.sh measure "$3" "$1/wago" "$2"
' sh "$wago" "$revision" "$out"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

## Tiling long strings across SIMD and integer registers

The opt-in `tiles` schedule checks 64 bytes per iteration with two
narrowed SIMD masks and one clean-tile test. The `tiles-gp` schedule
checks 48 bytes with SIMD and classifies the last two 64-bit words
with packed integer flags. It keeps the first event in address order.
The extra tile is entered only with at least 128 bytes remaining
and a span proven in bounds. The original entry, short scans, and
potentially trapping spans keep their access order.

All 16 Classic layouts passed the complete model comparison in both
module orders. Ratios are geometric means relative to the matched
as-simd control. Validate throughput counts original UTF-8 input MiB/s.

| Schedule | Runtime | Parse | Owned serialize | Validate | Validate MiB/s |
| --- | --- | ---: | ---: | ---: | ---: |
| SIMD tiles | V8 | 0.985× | 1.002× | 0.993× | 3,413 |
| SIMD tiles | JavaScriptCore | 0.987× | 0.995× | 0.954× | 3,484 |
| SIMD tiles | Wago | 1.000× | 1.006× | 0.998× | 2,889 |
| Mixed tiles | V8 | 0.981× | 1.001× | 0.967× | 3,307 |
| Mixed tiles | JavaScriptCore | 0.938× | 1.002× | 0.903× | 3,272 |
| Mixed tiles | Wago | 0.972× | 1.000× | 0.980× | 2,836 |

The mixed schedule improved V8 minified Poet validation by 8.3% to
7,445 MiB/s across both process orders. It slowed pretty GSOC 2018
validation by 12.9% on V8 and 24.7% on JavaScriptCore. Both modes
remain opt-in.

The full-model build used json-as `05a114f0`, as-simd `9dc833fd`,
AssemblyScript 0.28.20, and the same Wago code generation settings as
the previous section. Both tiles also passed the exhaustive UTF-16
event and trap oracle on json-as main `4bbe5d86`. The capture started
on battery and resumed on
AC with background VM activity. A stalled synchronous Python oracle
pipe was replaced with asynchronous I/O before resuming. All 224
receipts, including the 70 preserved before the restart, passed hash
and sample replay. The resumed foreground client returned success
after writing the final host snapshot, while the atock daemon
recorded an orphaned-child exit. The archive keeps all three host
snapshots.
[Complete receipts and per-layout rates](results/tiles/arm64.tar.gz) ·
[Geometric means](results/tiles/aggregate.jsonl) ·
[Module hashes](results/tiles/manifest.json).

```sh
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=tiles AS_SIMD_FIRST_LANE_JOBS=4
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/tiles-wago
out=build/json-classic/string-events-tiles/results
atock -t build -d 'as-simd: Classic tiled string builds' -- sh -eu -c '
  npm run build:transform
  AS_SIMD_JSON_EVENTS_CHECK_MODES=0,tiles,tiles-gp node corpora/json-as/string-events/check.mjs
  sh corpora/json-as/first-lane/run.sh build
  sh corpora/json-as/digit-runs/build-wago.sh "$1" corpora/json-as/window-scan/wago.go "$2"
' sh "$wago" "$revision"
atock -t bench -d 'as-simd: Classic tiled string comparison' -e 12m -- \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

For archive replay, point the reporter at the extracted `results`
directory. Set `AS_SIMD_FIRST_LANE_RESUME=1` when continuing a partial
run in the same directory with the same modules and settings.

## Owned string event masks

`AS_SIMD_JSON_STRING_EVENTS=owned-mask` uses the byte bitmask both to
test for an event and to find its position in the owned 32-byte loop.
`owned-nibbles` puts four bits per byte predicate into one 64-bit word.
A halfword shift moves both flags into each halfword's low byte. A
shuffle gathers those eight bytes for one vector-to-integer transfer
and a trailing-zero count. Both schedules retain the two original SIMD
loads, the short tail, and the conservative discard scan used in strict
SIMD mode.

At json-as `05a114f0`, the M4 Max geometric means across all 16 Classic
layouts were as follows. The matched transform uses the same target
profile with the two owned schedules disabled.

| Runtime | Direct mask vs. stock / matched | Packed nibbles vs. stock / matched |
| --- | ---: | ---: |
| V8 | 0.940× / 0.960× | 0.988× / 1.011× |
| JavaScriptCore | 0.984× / 0.988× | 1.002× / 1.018× |
| Wago | 0.983× / 0.987× | 0.993× / 0.997× |

Pretty GitHub Events reached 1,212 MiB/s on JavaScriptCore with packed
nibbles, 1.063× the matched transform with both orders within 0.4
percentage points of the combined ratio. The separate stock pair
reached 0.978×.
[M4 samples, rates and build hashes](results/arm64-owned-events.tar.gz).

The Ryzen 9 5950X completed the same 16 layouts.

| Runtime | Direct mask vs. stock / matched | Packed nibbles vs. stock / matched |
| --- | ---: | ---: |
| V8 | 1.005× / 1.005× | 0.983× / 0.992× |
| JavaScriptCore | 1.012× / 1.006× | 1.003× / 0.987× |
| Wago | 1.017× / 1.014× | 1.017× / 1.015× |

Both Wago variants reached 362 MiB/s on minified CITM Catalog, 1.14×
stock SIMD. The matched transform already reached 362 MiB/s on that
input. Both schedules remain opt-in after the complete comparisons.
[Ryzen samples, rates and build hashes](results/x64-owned-events.tar.gz).

To build and compare complete Classic parses, use the following from the
repository root. Set `arch=x64` when staging the modules, model runner,
and fixtures for a Ryzen capture. Wago uses the alternate code generation
settings that let both the baseline and candidates run the complete corpus.

```sh
arch=arm64
root=build/json-classic
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export AS_SIMD_CLASSIC_DIR="$root" AS_SIMD_FIRST_LANE_ARCH="$arch"
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=owned-events
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
atock -t test -d 'as-simd: prepare owned Classic string scans' -- env "PATH=$PATH" \
  GOPATH="$(go env GOPATH)" GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -eu -c '
  npm run build:transform
  AS_SIMD_JSON_EVENTS_CHECK_MODES=0,owned-mask,owned-nibbles node corpora/json-as/string-events/check.mjs
  sh corpora/json-as/classic.sh prepare
  sh corpora/json-as/first-lane/run.sh build
  sh corpora/json-as/digit-runs/build-wago.sh "$1/wago" corpora/json-as/window-scan/wago.go "$2"
' sh "$root" "$revision"
out="$root/owned-events-$arch/results"
atock -t bench -d 'as-simd: owned Classic string scans' -e 10m -- env "PATH=$PATH" \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$root/wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```

For replay, extract the capture and pass the extracted
`arm64-results` or `x64-results` directory to the reporter with the
corresponding rebuilt modules.

## Clamping byte classes before lookup

`AS_SIMD_CLAMPED_BYTE_SETS=1` recognizes sets containing a complete
interval at an end of signed or unsigned byte order and a few other
values. A SIMD min or max maps that interval to a single byte. The
optimizer then checks it and the remaining values with one nibble
lookup and compares the full result to reject nonmembers. The rule
checks for key collisions before emitting the lookup.

In json-as, the controls share one key, and quote and backslash each
have their own. Signed max retains the conservative discard scanner's
early exit on negative narrowed bytes. Unsigned max keeps the owned
scanner's exact byte classification.

Use the build and measurement commands above with
`AS_SIMD_JSON_STRING_EVENTS_CORPUS=clamped-events`,
`AS_SIMD_JSON_EVENTS_CHECK_MODES=0,clamped-byte-sets`, and
`out="$root/clamped-events-$arch/results"`. The Classic comparison
uses stock SIMD, the matched transform, and the clamping transform
across all 16 layouts.

On M4 Max, the complete Classic parse comparison produced the
following geometric means across the 16 layouts:

| Runtime | Clamped vs. stock SIMD | Clamped vs. matched as-simd |
| --- | ---: | ---: |
| V8 | 0.988× | 0.992× |
| JavaScriptCore | 0.972× | 0.998× |
| Wago | 0.983× | 0.980× |

Wago's minified CITM Catalog fell from 1,337 to 1,159 MiB/s against
the matched profile. The clamped rule remains opt-in. The capture
used json-as `05a114f0`, AssemblyScript 0.28.20, Node 26.4.0,
Bun 1.4.0, and Wago `40aa8e2f` built with Go 1.27.4. It resumed
the same module pairs after the initial run stopped at Bun startup.
[Module and input hashes, paired samples, and replayed rates](results/arm64-clamped-events/).
