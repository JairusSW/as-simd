# Packed-byte maps in erasure recovery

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
