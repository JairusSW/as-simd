# Packed-byte maps in erasure recovery

## One SIMD source for both targets

The [portable GF(256) decoder](portable.ts) uses the same AssemblyScript
SIMD intrinsics in both builds. With SIMD disabled, as-simd expands the
straight-line helpers into two 64-bit words, infers the primitive cursor
types from their initializers, and localizes the temporary SIMD state.
A second pass recognizes the byte maps after that lowering and folds
their dependent shifts into packed masks and integer multiplies.

The paired-word cursor schedules can then fuse the two passes, writing
both recovered shards while retaining their shared parity input and the
first shard in locals. The guard covers the complete input and output
spans. Calls with overlapping buffers or possible traps use the
original store order. The direct polyfill and the automatic builds use
the same source. The handwritten word baseline comes from `swar.ts`.

At 1 MiB, across aligned and one-byte-offset buffers, the SIMD-free build
produced the following results. Throughput comes from the handwritten
comparison. Each speedup uses its own paired measurements.

| Host and runtime | Optimized input MiB/s | vs. stock SIMD | vs. direct polyfill | vs. handwritten SWAR |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 9,261–9,270 | 1.88–1.91× | 740–750× | 1.04–1.05× |
| M4 Max JavaScriptCore | 9,096–9,475 | 1.75–1.77× | 614–621× | 0.99× |
| M4 Max Wago | 5,992–6,020 | 1.29–1.31× | 596–601× | 1.12–1.13× |
| Ryzen 5950X V8 | 3,865–4,540 | 1.20–1.47× | 406–441× | 0.99–1.02× |
| Ryzen 5950X JavaScriptCore | 2,554–3,200 | 1.03–1.24× | 320–383× | 1.21–1.29× |
| Ryzen 5950X Wago | 2,556–2,991 | 1.06–1.10× | 454–536× | 1.00–1.22× |

The direct polyfill boxes intermediate vectors. Against the allocation-free
word lowering, the selected schedules improved throughput by 1.62–2.37×.
The tuned native as-simd build was faster on all six host and runtime pairs.
The [capture](portable-erasure-capture.tar.gz) includes the exact Wasm modules,
inputs, raw samples, and verified reports.

Build and run the exact comparisons on ARM64 or AMD64:

```sh
arch=arm64
out=build/erasure-portable/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/erasure/cursor.sh build-portable "$arch"
atock -t bench -d 'as-simd: same-source portable erasure' -e 8m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/erasure/cursor.sh measure-portable "$1"
  done
' sh "$arch" "$out"
node corpora/erasure/cursor-report.mjs "$out/phase-0" "$out" 0 portable
node corpora/erasure/cursor-report.mjs "$out/phase-1" "$out" 1 portable
atock -t test -- sh corpora/erasure/cursor.sh verify-portable "$arch"
```

With the matching arch and runtime selected, normal SIMD-free builds use
four-block fusion on ARM64 and Ryzen V8, one-block fusion on Ryzen
JavaScriptCore, and four staged blocks on Ryzen Wago.
`AS_SIMD_PAIRED_WORD_CURSOR=0` keeps the packed byte maps without cursor fusion.

## Updating existing parity

The [RAID-6 parity update](parity-update.ts) reuses the XOR difference
between two versions of a shard. It XORs that difference into P and
XORs a GF(256) multiple into Q. The experimental build sets
`AS_SIMD_WORD_BYTE_MAP_LOCALS=1` to keep the shared difference in two word
locals. `AS_SIMD_PACKED_UPDATE_STORES=1` looks for a profitable packed
byte map inside an XOR store. It captures the incoming word and the
map's input at their original evaluations so overlapping spans retain
their original behavior.

The [handwritten schedules](parity-hand.ts) keep both updates in
general-purpose registers or assign P and Q to different execution units.
The mixed schedules both compute the XOR difference in SIMD, then extract
the two words for the GP update. This measures the cost of crossing register
files alongside any gain from sharing the work.

The native optimizer follows the byte map through the inlined helper's
locals and replaces it with two nibble lookups. On x64 the pass runs before
loop cloning so the bulk path and tail both inherit the rewrite. ARM64 uses
the measured late pass. Set `AS_SIMD_NATIVE_BYTE_MAP_STORES=0` to disable
the rewrite.

At 1 MiB, across aligned and one-byte-offset buffers:

| Host and runtime | Optimized native MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 11,785–12,769 | 2.25–2.40× | 1.71–1.81× | 1.00–1.01× |
| M4 Max JavaScriptCore | 14,180–18,913 | 2.59–3.25× | 2.20–2.68× | 1.00× |
| M4 Max Wago | 12,445–12,991 | 2.47–2.53× | 1.93–1.97× | 1.00× |
| Ryzen 5950X V8 | 5,744–6,101 | 1.76–1.80× | 1.25–1.26× | 1.00× |
| Ryzen 5950X JavaScriptCore | 7,656–10,669 | 2.70–3.94× | 2.70–4.41× | 1.00–1.11× |
| Ryzen 5950X Wago | 6,258–7,694 | 1.67–2.05× | 1.48–1.80× | 1.01–1.06× |

The rates use the stock SIMD pairs. Each ratio comes from its own paired
run. The selected native builds produce the same exported kernel body and
local types as the handwritten SIMD table implementation. With SIMD
disabled, the experimental packed maps reached 1.34–1.69× the earlier
word lowering and 1.00–1.06× handwritten SWAR. At 1 MiB, the mixed P
schedule reached 0.84–1.00× handwritten SIMD across the two hosts, while
moving Q to GP registers reached 0.31–0.86×.
[Exact modules, raw samples, and reports](parity-update-capture.tar.gz).

```sh
arch=arm64
out=build/erasure-parity-update/$arch
atock -t build -- sh corpora/erasure/cursor.sh build-parity-update "$arch"
atock -t bench -d 'as-simd: RAID-6 parity update' -e 4m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/erasure/cursor.sh measure-parity-update "$1"
  done
' sh "$arch" "$out"
node corpora/erasure/cursor-report.mjs "$out/phase-0" "$out" 0 parity-update
```

For the native comparison, build the parity-update profiles above first.
Use `build-parity-native` and `measure-parity-native` in the same commands,
set `out=build/erasure-parity-native/$arch`, and pass `parity-native` to the
report. Export `AS_SIMD_PARITY_NATIVE_SCHEDULE=late` while building on
ARM64 to reproduce the selected schedule. The archive also includes the
late x64 experiment. `verify-parity-native` checks that the normal optimizer
build emits the measured binary.

AssemblyScript 0.28.21 rebuilt the [24-program application cohort](../cohort)
with the new defaults. All nine Wasm profiles on each architecture matched
the pre-erasure revision `fb4dec30` byte for byte. The output oracle
passed for both builds, and all SIMD-free profiles validated with SIMD
and relaxed SIMD disabled.

## Forwarding across output passes

The native optimizer fuses eligible consecutive cursor loops. In the
GF(256) decoder, it computes four blocks of the first missing shard,
keeps those results and the P parity vectors in registers, and uses
them to produce the second shard. It still writes both outputs.
The packed field multiplies lower to two nibble lookups per block.

The fast path checks the full read and write spans, including the
equality of the shared input cursors. The original loops handle overlap,
short calls, address wrap, and memory traps. The ARM64 Wago schedule uses
an address-distance check to limit GP register pressure. The default
requires a compatible byte map, an XOR consumer, and a reusable input.
`AS_SIMD_CURSOR_MAP_FUSION=0` disables the rewrite.

At 1 MiB, across aligned and one-byte-offset buffers:

| Host and runtime | Input MiB/s | vs. stock SIMD | vs. previous as-simd | vs. handwritten fused SIMD |
| --- | ---: | ---: | ---: | ---: |
| Ryzen 5950X V8 | 7,855–8,285 | 2.39–2.74× | 1.45–1.54× | 1.33–1.34× |
| Ryzen 5950X JavaScriptCore | 12,701–17,556 | 5.00–6.77× | 1.36–1.62× | 1.31–1.58× |
| Ryzen 5950X Wago | 7,730–9,402 | 2.54–2.60× | 1.64–1.65× | 1.24–1.28× |
| M4 Max V8 | 15,170–16,427 | 3.17–3.22× | 1.48–1.51× | 1.52× |
| M4 Max JavaScriptCore | 20,690–26,660 | 3.99–4.70× | 1.31–1.61× | 1.08–1.57× |
| M4 Max Wago | 12,950–13,312 | 2.86–2.87× | 1.52× | 1.41–1.44× |

The rate column comes from the pair with the previous optimizer. The
stock and handwritten ratios come from their own pairs. The handwritten
source uses the same nibble lookup technique in a single fused loop.
The [capture](cursor-maps-capture.tar.gz) includes the raw measurements
for four loop schedules, both buffer sizes and placements, exact Wasm
modules, inputs, reports, hashes, and toolchain revisions.

To build, check and measure on either host, set `arch=arm64` for the Mac
or `arch=x64` for the Ryzen:

```sh
out=build/erasure-cursor/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/erasure/cursor.sh build "$arch"
atock -t test -- sh corpora/erasure/cursor.sh check "$arch"
atock -t test -- sh corpora/erasure/cursor.sh verify "$arch"
atock -t bench -d 'as-simd: erasure pass fusion' -e 6m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/erasure/cursor.sh measure "$1"
  done
' sh "$arch" "$out"
```

To regenerate a report from the checked-in capture:

```sh
out=build/erasure-cursor-replay
mkdir -p "$out"
tar -C "$out" -xzf corpora/erasure/cursor-maps-capture.tar.gz
(cd "$out" && shasum -a 256 -c SHA256SUMS)
node corpora/erasure/cursor-report.mjs "$out/x64/phase-0" "$out/x64" 0
```

## SIMD-free cursor fusion and mixed scheduling

The same cursor fusion recognizes the two packed-word passes in
`swar.ts`. It retains both outputs and reuses P parity while processing
several 64-bit words per loop group. The packed byte map is synthesized
from the caller's arithmetic. The original passes handle overlap,
possible traps, and short spans.

For the SIMD build, the `gp1`, `gp2`, and `gp3` schedules run one,
two, or three of every four blocks through packed integer instructions
and the remaining blocks through SIMD lookups. Each retains at least
one final SIMD block per group so vector locals retain their original
live-out values. The experiments ran at 0.16–0.96× the existing tuned
SIMD schedule. The SIMD profiles continue to use four SIMD blocks.

The SIMD-free build enables the schedules below for a pair of compatible
packed-byte and XOR passes with a shared input. The Ryzen JavaScriptCore
profile keeps the two passes. `AS_SIMD_WORD_CURSOR_MAP=0` disables
packed cursor fusion.

| Host and runtime | SIMD-free schedule | 1 MiB input MiB/s | vs. prior packed optimizer | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: |
| M4 Max V8 | 8 words | 8,944–9,109 | 1.53–1.57× | 1.82–1.84× |
| M4 Max JavaScriptCore | 8 words | 9,522–9,539 | 1.41–1.42× | 1.74–1.78× |
| M4 Max Wago | 4 words | 5,368–5,416 | 1.35–1.36× | 1.16–1.17× |
| Ryzen 5950X V8 | 8 words | 3,506–4,591 | 1.12–1.37× | 1.26–1.48× |
| Ryzen 5950X Wago | 8 words, staged stores | 2,627–3,420 | 1.41–1.46× | 0.88–0.99× |

The rate column comes from the paired runs against the previous
packed-word optimizer. Stock SIMD has its own paired runs and uses
the original SIMD source. The SIMD-free builds use the existing
packed-word implementation of the same decoder. The
[capture](cursor-mix-capture.tar.gz) includes the exact Wasm and raw
paired runs for all layouts on both hosts, for 64 KiB and 1 MiB inputs
at both placements.

```sh
out=build/erasure-cursor-mix/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/erasure/cursor.sh build-mix "$arch"
atock -t test -- sh corpora/erasure/cursor.sh verify-mix "$arch"
atock -t bench -d 'as-simd: mixed erasure' -e 6m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE=$phase AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/erasure/cursor.sh measure-mix "$1"
  done
' sh "$arch" "$out"
node corpora/erasure/cursor-report.mjs "$out/phase-0" "$out" 0 mix
```

## Packed-word affine synthesis

The [decoder](index.ts) recovers two missing shards from P and Q parity.
The [packed-word version](swar.ts) operates on eight bytes per register.
It originally computed multiplication by 14 as three dependent field
doublings followed by XORs. The transform option `AS_SIMD_WORD_AFFINE=1`
uses the existing nibble truth-table analysis to prove that the map is affine
and applies the same map to every byte. It picks a combination of masked
shifts and integer multiplies, shares identical input masks, and combines
independent terms with a balanced XOR tree. Each multiply broadcasts the
contribution of one bit per byte, so it cannot carry into a neighbor.

The option works on ordinary packed-word expressions and on the GP portion
of a generated mixed GP/SIMD loop. It is opt-in. The scalar comparison starts
from the existing packed-word decoder. The corpus also builds the original
AssemblyScript SIMD decoder and a handwritten factored SWAR implementation.
The build checks all 65,536 byte pairs, overlap, trapping stores and loads,
affine constants, and intermediate locals that remain live after a store.

## Throughput

The table reports MiB/s of input at 1 MiB.

| Host and runtime | Plain SIMD | Packed control | Handwritten SWAR | Automatic SWAR | vs packed control |
| --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | 10,208 | 3,718 | 5,806 | 5,890 | 1.58× |
| M4 Max JavaScriptCore | 11,765 | 4,138 | 6,594 | 6,766 | 1.63× |
| M4 Max Wago | 9,322 | 2,711 | 3,951 | 3,916 | 1.44× |
| Ryzen 7 7800X3D V8 | 3,648 | 2,574 | 3,506 | 3,531 | 1.37× |
| Ryzen 7 7800X3D JavaScriptCore | 4,910 | 2,239 | 3,051 | 3,131 | 1.40× |
| Ryzen 7 7800X3D Wago | 5,019 | 2,003 | 2,844 | 2,654 | 1.33× |

The JavaScript baselines use separate paired runs against the automatic
build. The automatic column comes from the packed-control pair. Every rate
combines median times from opposite module orders.
[Raw M4 samples](word-affine-results/arm64), [raw Ryzen samples](word-affine-results/x64).

### Mixed GP and SIMD

Four GF(16) doublings at 64 KiB on Ryzen, in MiB/s of input:

| Runtime | Plain SIMD | Prior mixed schedule | Handwritten mixed | Mixed with affine synthesis |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,263 | 6,973 | 5,739 | 9,154 |
| JavaScriptCore | 6,656 | 7,267 | 5,941 | 8,196 |
| Wago | 7,349 | 5,847 | 5,293 | 7,257 |

The JavaScript columns again use separate paired baselines. The last column
uses the prior mixed schedule as the baseline. The single doubling and byte
popcount are included as controls. [Mixed samples](word-affine-results/mixed-x64).

The ordinary optimizer selects SIMD lookup tables for this loop. Compared
directly with those defaults, the new mixed variant reached **9,260 MiB/s
from 8,748 on V8**, **8,295 from 23,331 on JavaScriptCore**, and **7,338
from 13,013 on Wago**. The engine differences favor keeping the existing
defaults. [Default comparison](word-affine-results/mixed-default).

## Reproduce

Use AssemblyScript 0.28.20 and the pinned Twitter input from the
[corpus guide](../README.md). Build the [Wago runner](../stream-order/wago.go)
against revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Run measurements
under the shared host lock.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/erasure/word-affine.sh build
arch=arm64
atock -t bench -d 'as-simd: packed erasure byte maps' -e 5m -- \
  sh corpora/erasure/word-affine.sh measure "build/word-affine/$arch" \
  build/twitter.min.json "$WAGO_RUNNER"
node corpora/erasure/report-word-affine.mjs "$arch" build/twitter.min.json "build/word-affine/$arch"
```

On Ryzen, `build-mixed` and `measure-mixed` select the four-doubling
GF(16) corpus. The controls use the same GP/SIMD and unrolling schedules
and disable nibble-table selection to isolate packed-word synthesis.
Use `x64` as the report architecture and append `mixed` after the results
directory when verifying that batch. Run `measure-mixed-default` with the same
arguments to compare with the ordinary optimizer and use `mixed-default`
as the report suite.
