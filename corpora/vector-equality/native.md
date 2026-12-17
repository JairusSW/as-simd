# SIMD counters for matching records

The ARM64 speed profile keeps whole-record equality counts in vector
lanes. Four comparisons produce four vectors of all-zero or all-one
32-bit lane masks. Signed narrowing packs each record's four masks into
one 32-bit lane. Comparing that packed lane with all ones tests all
16 bytes. The loop accumulates the resulting masks in SIMD and reduces
the four counters only after the grouped loop finishes.

The transform supports full integer comparison masks and zero tests on
vector XOR. It checks the complete input spans before grouping and
keeps the original loop for tails, unsafe spans, and shared memory.
It preserves both pointers and the final post-decrement count. The
corpus also checks invalid UTF-16 surrogate tags, single-bit differences
in both halves of each record, overflow of an existing scalar count,
and traps from nonzero load offsets.

## Apple M4 Max

Rates are geometric means across the four integer record exports and
count bytes from one input. Plain SIMD means AssemblyScript without
the transform. The previous optimizer uses its native default with
this pass disabled. Handwritten SIMD packs two records with a shuffle.

| Runtime | Input | Auto MiB/s | vs. plain SIMD | vs. previous optimizer | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 67,368 | 2.75× | 1.63× | 1.19× |
| JavaScriptCore | 64 KiB | 76,420 | 3.13× | 1.74× | 1.28× |
| Wago | 64 KiB | 31,222 | 2.01× | 1.23× | 1.11× |
| V8 | 1 MiB | 54,654 | 2.06× | 1.20× | 1.01× |
| JavaScriptCore | 1 MiB | 54,729 | 2.24× | 1.21× | 1.00× |
| Wago | 1 MiB | 38,042 | 2.04× | 1.22× | 1.14× |

On the UTF-16 surrogate-tag fixture at 1 MiB, the same pass reached
2.27×, 2.69×, and 2.31× plain SIMD on V8, JavaScriptCore, and Wago.
The four-record narrowing schedule improved whole-record performance
over both shuffle widths at 64 KiB. Its advantage at 1 MiB was clearest
on Wago. Input placement and benchmark settings were kept consistent
within each comparison. The host ran on AC with a background VM.
[Raw samples and per-kernel throughput](native-record-arm64.tar.gz).

The default ARM64 builds reproduce the three measured narrowing modules
byte for byte. All five native builds for the existing 24-program
cohort remained byte-identical, and their output checks passed.

## Reproduction

Use AssemblyScript 0.28.20 and the pinned Twitter input. The benchmark
compares four- and eight-record shuffle schedules with four-record
narrowing. The `direct` receipt profile uses whole-vector zero tests
with loop unrolling disabled.

```sh
npm run build:transform
AS_SIMD_RECORD_VERIFY_DEFAULT=1 sh corpora/vector-equality/build-native.sh
node corpora/vector-equality/native-check.mjs
bun corpora/vector-equality/native-check.mjs
root=build/corpora/vector-equality
rev=227dfd64ddb3760ae8547eb69a27da38c6cd8676
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > "$root/twitter.min.json"
sh corpora/json-as/digit-runs/build-wago.sh "$root/full-wago-runner" corpora/stream-order/wago.go "$rev"
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/full-input.bin" 65536
node corpora/vector-equality/full-input.mjs "$root/twitter.min.json" "$root/full-input-1m.bin" 1048576
python3 ~/benchmark-lock.py --wait --owner 'as-simd: SIMD record counts' -- sh -ec '
  for schedule in pairs4 pairs8 narrow4; do
    for size in 65536 1048576; do
      fixture="$1/full-input.bin"
      if [ "$size" = 1048576 ]; then fixture="$1/full-input-1m.bin"; fi
      out="$1/native-record-results/$schedule-$size"
      sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$out" "$size" "native-$schedule"
      node corpora/vector-equality/report-full.mjs arm64 "$fixture" "$out" "native-$schedule" > "$out/summary.jsonl"
    done
  done
' sh "$root"
```

Set `AS_SIMD_NATIVE_RECORD_COUNT=0` to disable the pass.

## Sampled record fields

When a complete bitmask gathers fewer sign bits than the comparison
produces, each gathered bit represents just one field. For example,
`i32x4.bitmask(i8x16.eq(a, b)) == 15` compares the four alpha bytes of
an RGBA vector. The transform masks an XOR down to those fields and
checks for zero. The packed GP path ORs the two XOR halves before
applying the same 64-bit mask. Both paths can batch independent records
under one loop branch.

The ARM64 speed profiles select this rewrite for native SIMD and SWAR on
V8, JavaScriptCore, and Wago. Set `AS_SIMD_CROSS_WIDTH_EQUALITY=0` to
restore the previous lowering. The corpus checks alpha, packed depth,
timestamps, and the upper bytes of UTF-16 code units. The captures
include plain SIMD, automatic SIMD, rule-off SWAR, automatic SWAR, and
a handwritten GP implementation.

At 1 MiB on M4 Max, the initial native candidate reached these rates in
input MiB/s. Each ratio uses its direct pair against plain SIMD.

| Runtime | Alpha | Depth | Timestamp | UTF-16 upper byte |
| --- | ---: | ---: | ---: | ---: |
| V8 | 44,577 (2.12×) | 44,446 (2.11×) | 43,885 (1.58×) | 43,645 (1.50×) |
| JavaScriptCore | 47,940 (1.90×) | 47,916 (1.90×) | 48,682 (1.64×) | 48,780 (2.22×) |
| Wago | 28,099 (1.57×) | 31,751 (1.74×) | 29,517 (1.50×) | 28,419 (1.78×) |

The initial automatic SWAR build still allocated the vector arguments
to the field-selection helper. Those captures reached 241–355 MiB/s
at 1 MiB. The follow-up lowers the selector to a scalar mask at its
call site and exposes the resulting loop to record batching.
The `--sampled-helpers` build checks that all four SWAR loops batch
records and contain no managed allocations. It also compares the
default module byte for byte with the benchmark candidate.
[Initial Wasm, inputs, and timing receipts](sampled-arm64.tar.gz).

At 1 MiB, the allocation-free SWAR build reached 34,264–37,332 MiB/s
on V8 and JavaScriptCore and 30,525–34,112 MiB/s on Wago in direct
pairs against plain SIMD. Wago reached **1.71–2.04× plain SIMD**,
**1.51–1.65× handwritten GP**, and **1.04–1.06× optimized native SIMD**
across the four kernels. The JS engines reached **1.26–1.31×**
handwritten GP. Their optimized native SIMD builds had higher throughput.
[Allocation-free Wasm and timing receipts](sampled-helpers-arm64.tar.gz).

```sh
root=build/corpora/vector-equality
atock -t build -d 'as-simd: sampled record equality' -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do sh corpora/vector-equality/build.sh --sampled arm64 "$engine"; done
  sh corpora/json-as/digit-runs/build-wago.sh "$1/full-wago-runner" corpora/stream-order/wago.go
  mkdir -p "$1/sample-inputs"
  for size in 65536 1048576; do
    node corpora/vector-equality/full-input.mjs build/twitter.min.json "$1/sample-inputs/$size.bin" "$size"
  done
' sh "$root"
atock -t bench -d 'as-simd: sampled record equality' -e 4m -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  for size in 65536 1048576; do
    fixture="$1/sample-inputs/$size.bin"
    out="$1/sampled-arm64-results/$size"
    sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$out" "$size" sampled
    node corpora/vector-equality/report-full.mjs arm64 "$fixture" "$out" sampled > "$out/summary.jsonl"
  done
' sh "$root"
```

To replay the archive, pass its extracted directory as
`AS_SIMD_EQUALITY_MODULES` and use its `sample-inputs` and
`sampled-arm64-results` paths with the reporter.
For the allocation-free capture, use `sampled-helpers` as the profile,
pass the second archive directory as `AS_SIMD_EQUALITY_MODULES`, and use
the original archive's two inputs.

### Matched SIMD, GP, and mixed record loops

The handwritten `sampled-mixed` comparison processes four records
per iteration. The controls use four SIMD comparisons or four packed
GP comparisons. The mixed loop alternates two of each. All three use
the same range guard, scalar count, and SIMD tail. The build checks that
the group has the expected number of vector and word loads. The capture
also includes the automatic native and SWAR profiles.

At 1 MiB, the following geometric means compare the handwritten mixed
schedule with each matched control across all four kernels.

| Runtime | vs four SIMD comparisons | vs four GP comparisons | vs automatic native SIMD |
| --- | ---: | ---: | ---: |
| V8 | 0.880× | 1.100× | 0.828× |
| JavaScriptCore | 0.919× | 1.092× | 0.836× |
| Wago | 0.995× | 1.100× | 0.932× |

At 64 KiB, the mixed schedule reached 0.943×, 0.960×, and 1.010×
the matched SIMD loop on V8, JavaScriptCore, and Wago, respectively.
[Wasm and timings in both orders](sampled-mixed-arm64.tar.gz).
Replay uses the earlier archive's inputs and the `sampled-mixed` profile.

```sh
root=build/corpora/vector-equality
atock -t build -d 'as-simd: mixed field-count loops' -- sh -eu -c '
  for engine in v8 jsc wago; do
    sh corpora/vector-equality/build.sh --sampled-helpers arm64 "$engine"
    sh corpora/vector-equality/build.sh --sampled-mixed arm64 "$engine"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$1/full-wago-runner" corpora/stream-order/wago.go
' sh "$root"
atock -t bench -d 'as-simd: mixed field-count loops' -e 4m -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  for size in 65536 1048576; do
    fixture="$1/sample-inputs/$size.bin"
    out="$1/sampled-mixed-arm64-results/$size"
    sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$out" "$size" sampled-mixed
    node corpora/vector-equality/report-full.mjs arm64 "$fixture" "$out" sampled-mixed > "$out/summary.jsonl"
  done
' sh "$root"
```

### Automatic eight-record schedules

`AS_SIMD_NATIVE_RECORD_COUNT=words8` uses packed GP comparisons for
all eight records in the guarded interior. `mixed8` interleaves four GP
comparisons with four vector comparisons and accumulates the SIMD lanes
in a vector across the loop. Both require two direct loads and retain the
ordered SIMD tail for short and potentially trapping spans. The
`--sampled-auto-mixed` corpus build compares those schedules with
plain SIMD, the automatic SIMD and SWAR profiles, and the handwritten
mixed loop.

| Runtime | 64 KiB vs native SIMD | 1 MiB vs native SIMD | 1 MiB vs handwritten mixed | 1 MiB vs automatic SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.080× | 0.961× | 1.160× | 1.238× |
| JavaScriptCore | 1.134× | 0.940× | 1.136× | 1.226× |
| Wago | 1.114× | 1.134× | 1.225× | 1.071× |

These are geometric means across all four kernels on M4 Max. At 1 MiB,
Wago reached 37,384–37,721 MiB/s in direct pairs against the automatic
native SIMD profile. The eight-record mixed loop also beat the
eight-record GP-only loop by 7–25% at 1 MiB across the three engines.
[Wasm and timing receipts](sampled-auto-mixed-arm64.tar.gz).
Replay uses the original archive's inputs and the `sampled-auto-mixed` profile.

The `--sampled-adaptive` build compares three further schedules:

- `AS_SIMD_NATIVE_RECORD_COUNT=field-adaptive` selects the mixed loop
  from 64 KiB on Wago and from 64 through 128 KiB on V8 and
  JavaScriptCore. The existing four-record SIMD schedule handles smaller
  inputs and the JS runtimes' larger inputs.
- `AS_SIMD_NATIVE_RECORD_COUNT=shuffle4` gathers selected bytes from
  record differences into contiguous comparison lanes. Four alpha bytes
  fit in an i32 lane; eight selected bytes fit in an i64 lane.
- `AS_SIMD_NATIVE_RECORD_COUNT=narrow8` keeps all eight records in
  SIMD and applies the four-record lane-packing reduction twice per
  group. Its direct pair against `mixed8` controls for the group size.

The ARM64 speed profiles select `shuffle4` for sampled fields on V8
and JavaScriptCore. Wago selects the guarded mixed schedule at 64 KiB
and above. Set `AS_SIMD_NATIVE_RECORD_COUNT=narrow4` to reproduce the
preceding native profile.

| Input size | V8 packed vs prior | JavaScriptCore packed vs prior | Wago guarded mixed vs prior | Wago mixed8 vs SIMD narrow8 |
| --- | ---: | ---: | ---: | ---: |
| 4 KiB | 1.361× | 1.344× | 1.040× | 1.026× |
| 32 KiB | 1.340× | 1.359× | 1.123× | 1.072× |
| 64 KiB | 1.303× | 1.359× | 1.113× | 1.065× |
| 128 KiB | 1.158× | 1.154× | 1.134× | 1.068× |
| 256 KiB | 1.176× | 1.167× | 1.154× | 1.085× |
| 1 MiB | 1.188× | 1.167× | 1.144× | 1.088× |

Figures are geometric means over the four sampled-field kernels. At
1 MiB, the packed SIMD paths reached 51,364–56,421 MiB/s on V8 and
55,477–57,537 MiB/s on JavaScriptCore. Wago's guarded mixed path
reached 36,053–38,247 MiB/s on the four kernels in its direct pairs.
The Wago mixed path only runs at 64 KiB and above. Wago's smaller
comparisons time the preceding SIMD schedule inside the new dispatch.
[Wasm, inputs, and raw timing receipts](sampled-adaptive-arm64.tar.gz).

The build checks both cutoffs, either input at the end of memory, and
aliased inputs against plain SIMD.

```sh
root=build/corpora/vector-equality
atock -t build -d 'as-simd: adaptive field counts' -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    sh corpora/vector-equality/build.sh --sampled-auto-mixed arm64 "$engine"
    sh corpora/vector-equality/build.sh --sampled-adaptive arm64 "$engine"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$1/sampled-adaptive-wago" corpora/stream-order/wago.go
  for size in 4096 32768 65536 131072 262144 1048576; do
    node corpora/vector-equality/full-input.mjs build/twitter.min.json "$1/sample-inputs/$size.bin" "$size"
  done
' sh "$root"
atock -t bench -d 'as-simd: adaptive field counts' -e 6m -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  export AS_SIMD_EQUALITY_WAGO="$1/sampled-adaptive-wago/wago"
  for size in 4096 32768 65536 131072 262144 1048576; do
    fixture="$1/sample-inputs/$size.bin"
    out="$1/sampled-adaptive-arm64-results/$size"
    sh corpora/vector-equality/measure-full.sh arm64 "$fixture" "$out" "$size" sampled-adaptive
    node corpora/vector-equality/report-full.mjs arm64 "$fixture" "$out" sampled-adaptive > "$out/summary.jsonl"
  done
' sh "$root"
```

### AMD64 comparison

On the Ryzen 9 5950X, Wago's AMD64 speed profile selects
`shuffle4` for sampled fields. The ratios below are geometric means across
the four kernels from paired captures in both module orders.

| Runtime | 64 KiB packed SIMD vs four-record SIMD | 1 MiB packed SIMD vs four-record SIMD | 1 MiB mixed vs eight-record SIMD |
| --- | ---: | ---: | ---: |
| V8 | 0.957× | 0.961× | 0.929× |
| JavaScriptCore | 1.028× | 1.001× | 0.994× |
| Wago | 1.044× | 1.086× | 0.870× |

At 1 MiB on Wago, packed SIMD reached **29,811–33,196 MiB/s**, or
**1.95–2.08× plain SIMD**. At 64 KiB it reached **27,131–28,905 MiB/s**,
or **1.80–2.00× plain SIMD**. The AMD64 V8 and JavaScriptCore defaults
use their existing schedules.
[Wasm, raw timings, inputs, and runtime revisions](sampled-adaptive-ryzen.tar.gz).

Build the same fixture with the x64 compiler profile. The corpus
explicitly enables packed equality helpers and eight-record SWAR batching
for its SWAR candidate. Its native control uses four SIMD records per
group. The AMD64 comparison measures these schedules independently of
the ARM64 defaults.

```sh
atock -t build -d 'as-simd: AMD64 sampled field schedules' -- sh -eu -c '
  npm run build:transform
  for engine in v8 jsc wago; do
    for profile in sampled-helpers sampled-mixed sampled-auto-mixed sampled-adaptive; do
      sh corpora/vector-equality/build.sh "--$profile" x64 "$engine"
    done
  done
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/json-as/digit-runs/build-wago.sh \
    build/corpora/vector-equality/sampled-ryzen-wago corpora/stream-order/wago.go
'
```

Stage the three `sampled-adaptive-x64-*` Wasm directories, the two
`sample-inputs` files, the Linux Wago runner, and the measurement scripts
on the Ryzen host. Run `measure-full.sh x64 "$fixture" "$out" "$size" sampled-adaptive`
in a single exclusive `atock --on remote -t bench` job for 64 KiB and
1 MiB. Set `AS_SIMD_EQUALITY_WAGO` to the staged Linux runner.

To replay, extract the archive, point `AS_SIMD_EQUALITY_MODULES` at the
extracted directory, and run `report-full.mjs x64` with the corresponding
file under `sample-inputs`, timing directory under `results`, and
`sampled-adaptive` profile.

### Comparing fields in different halves

`AS_SIMD_NATIVE_RECORD_COUNT=words8` and `mixed8` can compare asymmetric
constant masks, including partial bits in a flags field. The GP path
loads only the observed half when the other half's mask is zero. The
compiler can recover constant masks passed through inline helpers. The
optimizer checks the original full-width bounds before entering this
path, so a record that crosses the memory boundary still traps even if
its selected field would fit.

Build the AssemblyScript record-ID, flags, and combined-field programs
with `sh corpora/vector-equality/build.sh --sparse-fields TARGET ENGINE`.
The checker flips each of the 128 input bits individually and checks
exact-end and one-byte-past-end loads. For timings, pass `sparse-fields`
to `measure-full.sh` and `report-full.mjs` with a fixture generated by
`full-input.mjs`.

On M4 at 1 MiB, the packed `words8` schedule measured as follows.
Each cell gives input MiB/s and the ratio to paired stock SIMD.

| Program | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Record ID | 54,925 (1.56×) | 53,201 (1.81×) | 52,519 (2.29×) |
| Status flags | 55,145 (1.84×) | 54,920 (1.86×) | 51,464 (2.27×) |
| ID and type | 35,428 (1.19×) | 34,443 (1.18×) | 30,686 (1.55×) |

The mixed schedule was 8–19% faster than `words8` for the two
single-half programs on V8 and JavaScriptCore at 64 KiB, with nearly
equal rates at 1 MiB. On Wago, `words8` was 9–16% faster than
`mixed8` for those programs. Comparing fields in both halves reduces
the benefit of moving work to GP registers. The [archive](sparse-fields-arm64.tar.gz)
contains both sizes, the fixtures, the Wasm binaries, and raw samples
from both process orders.

For ARM64 speed builds, Wago selects the all-GP schedule when a mask
uses only one half of a record. It uses narrow GP loads when the two halves
select different widths of whole subwords. V8 and JavaScriptCore take
the mixed schedule for single-half masks that select partial bits within
a byte.

On AMD64, V8 and JavaScriptCore mix GP and SIMD for fields within one
32-bit word or two whole subwords of different widths. Wago uses narrow
GP loads for single-half masks with partial bits in a field that fits
within a 32-bit word.

The bulk path starts at 4,096 records (64 KiB), retaining the existing
loop for shorter or potentially trapping inputs. Set
`AS_SIMD_SPARSE_RECORD_COUNT=0` to compare with the shipping schedules
from before this change.

Build the paired default and shipping modules with
`sh corpora/vector-equality/build.sh --sparse-fields-selected ENGINE`
and pass `sparse-fields-selected` to the existing timing and reporting
scripts. The 65,504-byte case is two records short of the bulk cutoff.

The selected status-flags schedule measured **2.09–2.58× stock SIMD**
at 64 KiB and **1.74–2.32× stock SIMD** at 1 MiB across the three
M4 runtimes. At 1 MiB it delivered 50,685 MiB/s on V8, 53,487 MiB/s
on JavaScriptCore, and 52,924 MiB/s on Wago. In separate paired rounds,
that was 1.57×, 1.27×, and 1.75× the previous defaults. At 65,504 bytes,
the status-flags program was 1.13–1.33× the previous defaults.
The 24 application binaries matched the previous tuned builds byte
for byte. [Default-selection captures and Wasm](sparse-fields-selected-arm64.tar.gz).

On Ryzen 5950X at 1 MiB, `words8` achieved the following input
throughput and ratios to paired stock SIMD.

| Program | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Record ID | 31,260 (1.84×) | 30,577 (1.62×) | 26,906 (2.11×) |
| Status flags | 31,145 (1.77×) | 30,480 (1.61×) | 29,114 (2.16×) |
| ID and type | 22,438 (1.33×) | 18,600 (0.98×) | 19,935 (1.48×) |

For ID and type, the mixed schedule beat `words8` by 33–61% at
1 MiB across the three engines. The default schedule depends on the
target, runtime, and selected fields.
[Ryzen Wasm, fixtures, and raw samples](sparse-fields-ryzen.tar.gz).

### Loading only the compared bytes

`AS_SIMD_NATIVE_RECORD_COUNT=trim8` restricts each GP load to the
smallest 1-, 2-, 4-, or 8-byte window that covers the selected bits in
that half of the record. As with `words8`, the optimizer first checks
the full 16-byte footprints of both original vector reads.

Build with `sh corpora/vector-equality/build.sh --sparse-fields-trimmed TARGET ENGINE`.
This compiles stock SIMD, the full-word GP schedule, the narrow-load
schedule, and handwritten AssemblyScript with the same guard and
eight-record reduction. Pass `sparse-fields-trimmed` to the existing
timing and reporting scripts to compare those four profiles.

At 1 MiB on M4 Wago, the narrower loads took ID and type from 31,083
to 35,721 MiB/s, or **1.75× stock SIMD** and **1.39× the handwritten
loop**. Narrow loads for status flags matched the full-word schedule
on V8 and JavaScriptCore. V8 lost 29–36% to full words for the other
two programs, so this schedule remains opt-in.
[Wasm and raw comparisons](sparse-fields-trimmed-arm64.tar.gz).

`trim32` keeps the comparison in 32-bit registers when every selected
field fits a subword load. At 1 MiB, this raised V8's record-ID and
combined-field rates by **57%** and **43%** versus the earlier narrow
loads. The new rates were within 3% of the handwritten loops. Wago
reached **36,151 MiB/s** on the combined field, or **1.77× stock SIMD**
and **1.40× handwritten AssemblyScript**. The 32-bit schedule remains
opt-in while its default coverage is evaluated.
[Raw comparisons](sparse-fields-trim32-arm64.tar.gz).

The `sparse-fields-candidates` suite directly compares `trim32` and
`mixed8` with the current default. It also includes stock SIMD and the
handwritten loop. Use it with `build.sh`, `measure-full.sh`, and
`report-full.mjs` for either target architecture.

For the combined ID-and-type field on M4 Wago, `trim32` reached
**30,657 MiB/s at 64 KiB** and **32,848 MiB/s at 1 MiB**, respectively
**1.07×** and **1.10×** the previous default. Mixed GP/SIMD reached
1.03× and 1.12× in its own pairs. At 1 MiB on V8 and JavaScriptCore,
`trim32` delivered 0.76× and 0.65× the prior default on this field.
[Paired results against the prior defaults](sparse-fields-candidates-arm64.tar.gz).

On Ryzen at 1 MiB, the mixed schedule reached **30,422 MiB/s**
on V8 and **31,828 MiB/s** on JavaScriptCore for the combined field,
or **1.13×** and **1.26×** the prior defaults in direct pairs.
For status flags it reached 33,675 and 31,902 MiB/s, or 1.61× and
1.26×. Ryzen Wago favored its prior default for the combined field.
Its status-flags comparison reached **31,866 MiB/s (1.42× the prior
default)** with `trim32`.
[Ryzen paired results against the prior defaults](sparse-fields-candidates-ryzen.tar.gz).

The AMD64 defaults at 1 MiB reached 29,666 MiB/s for the combined field
on V8 and 32,165 MiB/s on JavaScriptCore, respectively 1.12× and 1.28×
the prior defaults in separate pairs. The selected Wago status-flags
schedule reached 30,853 MiB/s, or 1.42× its prior default.
[Ryzen default comparisons and repro fixtures](sparse-fields-selected-ryzen.tar.gz).

The Wago ARM64 default now uses narrow GP loads when a mask selects
two whole subwords of different widths. For the combined field, the
selected schedule achieved 22,107 MiB/s at 16 KiB, 30,020 MiB/s at
64 KiB, and 36,192 MiB/s at 1 MiB. These were 1.065×, 1.054×, and
1.085× the prior default in paired Wago runs. At 1 MiB the selected
schedule reached 1.775× stock SIMD.
[Wasm, input fixtures, and raw Wago pairs](sparse-fields-subword-arm64.tar.gz).

### Packing sampled comparisons before reduction

`AS_SIMD_NATIVE_RECORD_COUNT=packed-mixed8` alternates four SIMD record
comparisons with four GP comparisons. The SIMD path packs up to eight
sampled bytes per record from the XOR differences and applies the bit
mask to the packed vectors. The GP path loads only the 1-, 2-, or
4-byte windows that cover the fields. Both paths retain the original
16-byte load bounds.

Build a stock, current-default, and experimental comparison with
`sh corpora/vector-equality/build.sh --sparse-fields-packed-mixed ENGINE TARGET`.
Measure and report the `sparse-fields-selected` suite with
`AS_SIMD_EQUALITY_MODULES=build/corpora/vector-equality/packed-mixed`.

On M4 Max at 1 MiB, the experimental schedule measured the following
MiB/s and paired ratios to each runtime's current default.

| Program | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Record ID | 55,524 (1.00×) | 55,524 (1.00×) | 46,758 (0.90×) |
| Status flags | 52,188 (0.98×) | 55,411 (1.00×) | 46,288 (0.91×) |
| ID and type | 39,646 (0.86×) | 44,419 (0.81×) | 32,471 (0.93×) |

At 64 KiB, JavaScriptCore's ID and status flags improved by 3% and
5%. The combined field lost 9–10% on both JavaScript engines, so
the schedule remains opt-in.
[Wasm, inputs, and paired M4 measurements](sparse-fields-packed-mixed-arm64.tar.gz).

On Ryzen at 1 MiB, this experiment reached 1.00×, 1.00×, and
0.96× the current default for status flags on V8, JavaScriptCore,
and Wago. The combined field reached 0.85×, 1.02×, and 0.94×.
[Paired Ryzen measurements](sparse-fields-packed-mixed-ryzen.tar.gz).
