# Fixed-width runs in the utf-as decoder

The installed utf-as decoder identifies UTF-8 continuation bytes in each
64-byte window. In a three-byte run it normally dispatches five separate
12-byte decodes. The opt-in transform uses that existing continuation
mask to combine those calls. It packs three code-point fields into each
32-bit lane, narrows pairs of groups together, and writes the same
40 bytes of UTF-16. The rest of the decoder keeps its normal dispatch.

The transform checks the pinned decoder and its dependencies, requires
private Wasm32 memory, and keeps the existing path for overlapping
source and destination spans or possible bounds traps. The packed path
preserves the pinned decoder's permissive behavior after its existing
malformed-byte check. It can also run alongside the supplementary-character
rule. The default ARM64 supplementary build remains byte-identical.

Set `AS_SIMD_UTF_FIXED_WIDTH=reload` to load five 12-byte groups
separately, or `AS_SIMD_UTF_FIXED_WIDTH=reuse` to form the groups from the
four vectors already loaded by the decoder. The measured automatic build
uses `reload` for x64 V8 and JavaScriptCore and `reuse` for x64 Wago.

## Throughput

These are MiB/s of UTF-8 input on the Ryzen 7 7800X3D. Each arrow compares
the prior transform and the automatic fixed-width build across both module
orders. The dense fixture repeats `世界漢字中文東京京都。`. The HTML workload
is a complete Chinese Wikipedia fixture from the utf-as benchmark corpus.

| Runtime | Dense three-byte text | Complete Chinese HTML |
| --- | ---: | ---: |
| V8 | 5,384 → 9,150 | 7,413 → 7,171 |
| JavaScriptCore | 5,892 → 7,269 | 7,433 → 6,762 |
| Wago | 4,172 → 8,244 | 5,175 → 4,982 |

The dense fixture reached 1.70× the previous transform on V8 and 1.98×
on Wago. JavaScriptCore reached 1.23×. The complete Chinese, English,
Japanese, and Russian HTML fixtures contain enough mixed-width text
to dilute that gain. Compared with the prior transform, the x64
JavaScriptCore builds were slower on all four complete HTML files.
The fixed-width rule stays opt-in.

The handwritten experiments also cover two-byte windows, an earlier
three-byte shape check, and grouped ASCII prefixes within mixed windows.
On Hub, grouping ASCII prefixes changed complete HTML throughput by
about −6% to +2% across the three engines. The exploratory M4 HTML trials
also showed variation between process orders. [M4 HTML samples](../../results/arm64-utf-fixed-node-reload-wiki-forward.jsonl),
[V8 dense text](../../results/hub-utf-fixed-node-auto-text-forward.jsonl),
[JavaScriptCore dense text](../../results/hub-utf-fixed-bun-auto-text-forward.jsonl),
[Wago dense text](../../results/hub-utf-fixed-wago-forward.jsonl),
[V8 HTML](../../results/hub-utf-fixed-node-auto-wiki-forward.jsonl),
[JavaScriptCore HTML](../../results/hub-utf-fixed-bun-auto-wiki-forward.jsonl),
[Wago HTML](../../results/hub-utf-fixed-wago-plain-wiki-forward.jsonl).

## ASCII runs inside mixed UTF-8

The transform can combine two or four of the stock decoder's 12-byte
ASCII iterations. It checks the same continuation bits as those
iterations, writes the same final scratch bytes, and resumes using the
remaining mask. The wider accesses require in-bounds spans and guard
against stores overwriting unread input. Short runs and potentially
trapping accesses use the original-width stores.

On M4 Max, a separate fused version moved the ASCII test out of the
table helper and used it for both the original-width and grouped stores.
It recovered most of the regressions seen with a separate grouping test.
Throughput is UTF-8 input MiB/s against the same as-simd profile with the
experiment disabled.

| Input | V8, control → fused | JavaScriptCore, control → fused | Wago, control → fused |
| --- | ---: | ---: | ---: |
| Twitter JSON | 10,774 → 10,843 | 11,369 → 11,419 | 7,885 → 7,800 |
| Canada JSON | 29,546 → 29,177 | 29,670 → 29,783 | 25,283 → 24,879 |
| CITM catalog | 21,852 → 22,198 | 22,825 → 22,893 | 22,235 → 21,826 |
| 108 ASCII bytes between multibyte characters | 3,762 → 4,011 | 4,187 → 4,458 | |

Set `AS_SIMD_UTF_DECODE_DISPATCH=ascii-fused` to opt in. The 48-byte fixture lost 2.4% on
V8 and 1.6% on JavaScriptCore, and dense three-byte text lost 10.6% on
JavaScriptCore. Differential checks cover valid output, malformed bytes,
partial writes on traps, overlapping buffers, and mutable lookup tables.
[Raw samples and verified rates](ascii-dispatch-arm64.tar.gz).

```sh
npm run build:transform
out=build/utf-fixed-width/ascii-dispatch
json=../json-as/assembly/__benches__/payloads
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs arm64 "$engine" \
    plain ascii-control ascii-pairs ascii-runs ascii-fused ascii-test
done
export UTF_FIXED_BASELINE=ascii-control UTF_BENCH_ASCII_RUNS=1
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: mixed UTF decoding' -- \
  sh corpora/utf-as/fixed-width/measure.sh arm64 "$json" "$out" "$WAGO_RUNNER" \
    plain ascii-pairs ascii-runs ascii-fused
```

## Two-byte runs

Use `AS_SIMD_UTF_FIXED_WIDTH=two` to combine the three direct decodes in
an alternating continuation window. The decoder still handles the last
group through its table. The `two-mixed` schedule decodes the third vector
with two GP words using packed shifts and masks.

The `two-window` schedule recognizes the full two-byte shape before
gathering the continuation mask. It checks the live table row for the
tail and writes all 64 bytes, including the last four scratch bytes.
The source and destination cursors advance by 60 bytes. Bounds, overlap,
and lookup-table guards keep the normal decoder for other cases.
`two-window-mixed` uses GP arithmetic for the third vector.

MiB/s of input on M4 Max for the dense Cyrillic fixture. The handwritten
version combines the three direct calls and keeps the ordinary tail.
Each JavaScript rate uses a separate comparison with the current
transform and combines medians from both orders. Wago uses one shared
process per order.

| Runtime | Plain SIMD | Handwritten grouping | Prior transform | Whole-window SIMD | Whole-window SIMD + GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 8,154 | 12,127 | 7,785 | 15,401 | 14,596 |
| JavaScriptCore | 9,269 | 11,932 | 8,744 | 19,738 | 18,842 |
| Wago | 4,812 | 6,989 | 5,044 | 10,720 | 9,512 |

The M4 ran on battery. Complete Russian HTML in the same batch measured
4,222 → 4,462 MiB/s on V8, 4,161 → 3,481 on JavaScriptCore, and
3,034 → 2,872 on Wago.
[M4 paired samples](two-results/arm64).

MiB/s for the same Cyrillic fixture on Hub's Ryzen 7 7800X3D.

| Runtime | Plain SIMD | Handwritten grouping | Prior transform | Whole-window SIMD | Whole-window SIMD + GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 5,738 | 7,327 | 6,407 | 11,530 | 10,546 |
| JavaScriptCore | 6,458 | 5,789 | 6,630 | 10,321 | 9,801 |
| Wago | 5,342 | 6,777 | 5,152 | 9,005 | 7,744 |

An instrumented decoder took the whole-window path 648 times on 38,912
bytes of dense Cyrillic. It took the path zero times on the four HTML
documents and three JSON documents. The two-byte schedules remain opt-in.
[Ryzen paired samples](two-results/x64).

The `two-window-probe` repeat checks the first four pairs together in a
GP word before testing the whole window. On dense Cyrillic it was 4–7%
slower than the one-byte check on M4 and 1–4% slower on Ryzen. In the
repeat Russian HTML comparison on JavaScriptCore, the probe reached
4,034 MiB/s against 3,933 for the control on M4, and 3,514 against 4,116
on Ryzen. The M4 repeat recorded concurrent virtualization and indexing.
[Repeat samples](two-follow).

Build the same modules from the pinned sources below. The two-byte
correctness check exhausts valid code points in this width and compares
the normal decoder's partial writes, lookup mutations and bounds traps.

```sh
npm run build:transform
arch=arm64
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs "$arch" "$engine" \
    plain two-control two-hand two two-mixed two-window two-window-mixed
done
node corpora/utf-as/fixed-width/build.mjs "$arch" v8 two-test
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
json=../json-as/assembly/__benches__/payloads
out=build/utf-fixed-width/two-results/$arch
python3 ~/benchmark-lock.py --wait --owner as-simd-two-byte-utf -- \
  sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$json" "$wiki" "$out" "$WAGO_RUNNER"
UTF_FIXED_BASELINE=two-control node corpora/utf-as/fixed-width/report.mjs \
  "$arch" text "$json" "$out" '' plain two-hand two two-mixed two-window two-window-mixed
```

For the complete documents, use `files "$json"` or `wiki "$wiki"` in
place of `text "$json"`. Use `arch=x64` on Hub.
To reproduce the repeat, build `two-window-probe` on each engine and pass
`two-window two-window-probe` after the runner path. Use the same two
profile names at the end of the report command.

```sh
node corpora/utf-as/fixed-width/count-windows.mjs \
  build/utf-fixed-width/arm64-v8/two-window.wasm "$json" "$wiki"
```

## Continuation masks in mixed-width documents

The normal decoder builds a 64-bit continuation mask for every dirty
window. The GP schedule identifies the `10` tag in each byte by keeping
bit 7 where bit 6 is clear. A 64-bit multiply packs the eight flags into
one byte. This gives the same mask for all input bytes, including malformed
sequences. The original vector reads, invalid-byte test and conversion
dispatch stay in order.

The experiment compares extracting GP words from SIMD registers, reloading
them from the checked input, and using SIMD for half the mask. Another
variant combines the ASCII and invalid-byte tests through a shared SIMD
maximum. The adaptive schedule uses the original SIMD gathering when the
first eight bytes are all non-ASCII and uses packed GP words otherwise.
The ARM64 JavaScriptCore speed profile selects it automatically.

The following are MiB/s of UTF-8 input for whole-file decoding on the M4
Max. Each arrow compares with the previous transform in both module orders.
The V8 column uses the GP reload experiment. The JavaScriptCore and Wago
columns show the adaptive experiment.

| Document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Twitter JSON | 10,723 → 11,703 | 10,454 → 11,106 | 8,001 → 7,917 |
| Chinese HTML | 6,428 → 6,724 | 6,458 → 7,222 | 4,729 → 4,892 |
| English HTML | 19,200 → 19,855 | 19,521 → 20,377 | 16,371 → 16,373 |
| Japanese HTML | 5,780 → 6,214 | 5,470 → 6,209 | 4,438 → 4,582 |
| Russian HTML | 3,714 → 4,470 | 3,930 → 4,383 | 3,147 → 3,205 |

JavaScriptCore's dense two- and three-byte fixtures measured within 2% of
the previous transform in both adaptive runs. Unconditional GP reloads
were faster on some mixed documents and lost 6–8% on the dense two-byte
fixture. The M4 ran on battery with background virtualization and desktop
activity. [Mask layouts](mask-results/arm64), [shared gates](mask-follow/arm64),
[adaptive sweep](mask-adaptive/arm64), [repeat](mask-repeat/arm64).

On Ryzen, GP reloads reduced Twitter decoding from 10,489 to 9,178 MiB/s
on V8, from 10,736 to 9,152 on JavaScriptCore, and from 8,167 to 7,179 on
Wago. The half-SIMD schedule reduced the loss. The shared SIMD maximum
alone stayed closer to the prior profile. These experiments are opt-in
on x64. [Ryzen mask layouts](mask-results/x64), [Ryzen repeat](mask-follow/x64).

The M4 JavaScriptCore size sweep compared the selected default with the
prior transform on 33-byte to 4 KiB buffers. The mixed fixture gained
4–7% above 80 bytes. The 608-byte dense two-byte fixture lost 7%, and
the 2,432-byte version stayed within 1%. [Short-buffer samples](mask-short/arm64).

Use `AS_SIMD_UTF_CONTINUATION=0` to compare with the prior transform.
The build checks per-byte mutations across all four input vectors, along
with lookup-table mutation, overlap, bounds traps, and composition with
the other UTF decoder rules. The default build check compares emitted Wasm
byte for byte with the benchmarked profile.

```sh
npm run build:transform
arch=arm64
json=../json-as/assembly/__benches__/payloads
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
out=build/utf-fixed-width/mask-repeat/$arch
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs "$arch" "$engine" \
    plain mask-control mask-loads mask-adaptive mask-default
done
node corpora/utf-as/fixed-width/build.mjs "$arch" v8 mask-test
UTF_FIXED_BASELINE=mask-control python3 ~/benchmark-lock.py --wait --owner as-simd-utf-masks -- \
  sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$json" "$wiki" \
  "$out" "$WAGO_RUNNER" plain mask-loads mask-adaptive
UTF_FIXED_BASELINE=mask-control node corpora/utf-as/fixed-width/report.mjs \
  "$arch" wiki "$wiki" "$out" '' plain mask-loads mask-adaptive
```

Use `arch=x64` for the first two sweeps on Hub. Measure and report
`plain mask-words mask-mixed mask-loads` for the first sweep and
`mask-loads mask-mixed-loads mask-gate mask-load-gate` for the follow-up.
Build those profiles with the same names before timing them.

### Collecting continuation flags in SIMD

`AS_SIMD_UTF_CONTINUATION=pairwise` gives the four flags in each group
weights of 1, 2, 4 and 8. Pairwise SIMD sums form each nibble. Two
narrowing stages and a byte shuffle combine the nibbles into one
64-bit mask. `pairwise-dot` forms the nibbles with a halfword dot
product. `pairwise-mixed` collects the first 32 flags in SIMD and
uses packed GP arithmetic for the other 32.

`pairwise-adaptive` selects the SIMD collector when the first eight
bytes are non-ASCII. V8 and JavaScriptCore use packed GP arithmetic
for the other windows. Wago ARM64 uses `pairwise-gated`, which tests
the first full vector and uses ordinary SIMD bitmasks for other
windows. The scalar fallback alongside the pairwise branch exceeded
the pinned Wago ARM64 compiler's transient register limit.

At 1 MiB-class document sizes on M4 Max, the geometric means across
the seven complete JSON and HTML inputs changed as follows. Each
comparison uses the production decoder as its paired baseline.

| Runtime | Pairwise SIMD | Adaptive |
| --- | ---: | ---: |
| V8 | 0.92× | 1.03× |
| JavaScriptCore | 0.93× | 1.00× |
| Wago | 0.98× | 1.00× |

With adaptive collection, V8's Chinese HTML decoding went from 6,176
to 6,606 MiB/s, Japanese HTML from 5,662 to 5,924 MiB/s, and Russian
HTML from 4,135 to 4,343 MiB/s. Twitter JSON stayed within 1%.
The synthetic ASCII-to-three-byte fixture lost about 5% on V8.
JavaScriptCore's adaptive collector gained 13% on dense two-byte
text and 14% on dense three-byte text. These schedules remain opt-in.
Both captures ran on AC with an active VM and Spotlight indexing.
[Pairwise samples](continuation-pairwise-arm64.tar.gz).
[Adaptive samples](continuation-pairwise-adaptive-arm64.tar.gz).

The differential checker covers malformed bytes, live lookup-table
mutations, overlaps, traps, and composition with fixed-width decoding.
The full-document checks compare all output bytes with the host
decoders. Build the Wago runner against the pinned revision above.

```sh
npm run build:transform
arch=arm64
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs "$arch" "$engine" \
    plain cont-default cont-pairwise cont-pairwise-mixed cont-pairwise-dot cont-pairwise-adaptive
done
node corpora/utf-as/fixed-width/build.mjs "$arch" v8 mask-test
json=../json-as/assembly/__benches__/payloads
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
out=build/utf-fixed-width/continuation-pairwise/results
export UTF_FIXED_BASELINE=cont-default
set -- plain cont-pairwise cont-pairwise-mixed cont-pairwise-dot
python3 ~/benchmark-lock.py --wait --owner 'as-simd: pairwise UTF-8 continuation masks' -- \
  sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$json" "$wiki" "$out" "$WAGO_RUNNER" "$@"
node corpora/utf-as/fixed-width/report.mjs "$arch" files "$json" "$out" '' "$@"
node corpora/utf-as/fixed-width/report.mjs "$arch" wiki "$wiki" "$out" '' "$@"
```

For the adaptive capture, pass only `cont-pairwise-adaptive` as the
candidate in the measurement and report commands. Extract either
archive and point the reporter at its results directory to replay it.

## Pairing mixed-width table decodes

`AS_SIMD_UTF_DECODE_DISPATCH=plan` looks up two consecutive decode
descriptors before writing either group. `loads` also reads both
input vectors ahead of the stores. `pack` combines the two stores
when each group produces four UTF-16 units. The guard checks input
bounds and keeps the paired stores clear of the input and both live
lookup tables. The ordered decoder handles supplementary table rows,
malformed descriptors and short windows.

`table-compact` keeps the original dispatch and delays supplementary
arithmetic until the surrogate mask is nonzero. It packs the two
payload fields and fixed surrogate tags with bitwise OR.
`table-shared` also shares a shuffle across the three table cases and
rejects an invalid table index before reading a shuffle row. These
table variants preserve the original load and store order.

Geometric means on the seven complete JSON and HTML documents compare
each candidate with the production decoder on M4 Max.

| Schedule | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Two descriptors | 0.986× | 0.974× | 0.931× |
| Two input loads | 0.979× | 0.973× | 0.946× |
| Coupled narrowing and store | 0.951× | 0.984× | 0.922× |
| Deferred surrogate arithmetic | 1.005× | 0.996× | 0.988× |
| Shared table shuffle | 0.997× | 0.982× | 0.969× |

The shipped decoder keeps its previous dispatch. The table variants
save 54 and 92 Wasm bytes, respectively, across all three runtime
profiles. The Wago and JS checks compare whole documents against Go
and the host decoders. The differential fixture also mutates the
first and second lookup entries, changes the shuffle rows, and
compares malformed results, overlap and writes before traps.
The captures ran on AC with an active VM, Docker and indexing.
[Pairing samples](paired-dispatch-arm64.tar.gz).
[Table-dispatch samples](table-dispatch-arm64.tar.gz).

Use the same commands as for continuation masks with these profiles.

```sh
npm run build:transform
arch=arm64
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs "$arch" "$engine" \
    plain cont-default pair-plan pair-loads pair-pack table-compact table-shared
done
node corpora/utf-as/fixed-width/build.mjs "$arch" v8 pair-test
export UTF_FIXED_BASELINE=cont-default
```

For the paired capture use `plain pair-plan pair-loads pair-pack`
as the candidates. For the table capture use
`table-compact table-shared`. Extract either archive and give
`report.mjs` the resulting directory.

## Packing bounded lanes without saturation

`AS_SIMD_NARROW_PACK=shuffle` rewrites unsigned narrowing when bit masks
and logical shifts prove every wide lane fits the destination. It
packs the low bytes from both operands directly. `swizzle` uses a
one-input lookup for repeated operands. The rule applies to 32-bit lanes
narrowed to 16 bits and 16-bit lanes narrowed to 8 bits. It preserves
ordered evaluation of both operands, including live assignments and
potentially trapping loads. Both forms remain opt-in.

In utf-as v0.4.0, the optimizer replaces two narrowing sites in the
mixed-width UTF-8 decoder. The ARM64 capture compares stock utf-as and
both packing forms with the current as-simd decoder. Across three JSON
and four HTML documents, the geometric means relative to as-simd were:

| Runtime | Shuffle | Swizzle |
| --- | ---: | ---: |
| V8 | 1.009× | 0.997× |
| JavaScriptCore | 1.010× | 0.996× |
| Wago | 0.994× | 0.986× |

V8's Russian HTML decode rose from 4,095 to 4,570 MiB/s with the shuffle,
with gains of 7% and 16% in the two orders. Dense three-byte text slowed
11% on V8 and 15% on Wago with that same form. The December 13 capture
ran on M4 Max on AC power with a background VM and indexing activity.
The exact-output checker covers every valid three-byte code point,
mutated bytes and lookup tables, overlapping memory, bounds traps, and
partial writes. Wago separately matched Go on the complete benchmark
inputs. [Raw samples](bounded-packing-arm64.tar.gz),
[MiB/s for all inputs](bounded-packing-arm64.txt).

Use AssemblyScript 0.28.20 and utf-as `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs arm64 "$engine" \
    plain narrow-control narrow-shuffle narrow-swizzle
done
node corpora/utf-as/fixed-width/build.mjs arm64 v8 narrow-test
root=build/utf-fixed-width/narrow-pack
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/utf-as/threshold/wago.go
json=../json-as/assembly/__benches__/payloads
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
export UTF_FIXED_BASELINE=narrow-control
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: bounded narrowing' -- \
  sh corpora/utf-as/fixed-width/measure-two.sh arm64 "$json" "$wiki" \
  "$root/results" "$root/wago-build/wago" plain narrow-shuffle narrow-swizzle
for suite in text files wiki; do
  inputs="$json"
  if [ "$suite" = wiki ]; then inputs="$wiki"; fi
  node corpora/utf-as/fixed-width/report.mjs arm64 "$suite" "$inputs" "$root/results" '' \
    plain narrow-shuffle narrow-swizzle
done
```

## Packing triplets into UTF-16 lanes on ARM64

The triplet schedules pack eight UTF-16 halfwords directly from
24 UTF-8 bytes. Two shuffles separate the lead bytes from the last
two bytes of each triplet. Halfword masks and shifts assemble the
three fields without a 32-bit narrowing step.

- `three-halves` uses the continuation mask and processes 60 input bytes.
- `three-mixed` writes the last four halfwords with two GP words.
- `three-early` checks the byte tags ahead of the continuation mask.
- `three-runs` packs pairs of adjacent 12-byte decodes inside a mixed
  window. The guard covers the original lookahead so a possible trap
  still uses the ordered path.
- `three-prefix` checks the leading byte tags once and dispatches to
  a separate loop. It hands the first unmatched window to the existing
  decoder at the original boundary.

At `-O3`, the ARM64 Wago profile selects `three-prefix` by default.
The V8 and JavaScriptCore schedules remain opt-in. On dense three-byte
text, V8 reached 9,924 MiB/s and JavaScriptCore reached 21,747 MiB/s
with the prefix. The same builds lost 4% and 6% on Russian HTML in
the paired capture. Wago measured the following input MiB/s.

| Input | Stock utf-as | Previous as-simd | Prefix | Gain over previous |
| --- | ---: | ---: | ---: | ---: |
| Dense three-byte text | 3,941 | 3,908 | 6,791 | 1.74× |
| Chinese HTML | 4,928 | 4,644 | 4,785 | 1.03× |
| Japanese HTML | 4,166 | 4,130 | 4,096 | 0.99× |
| Twitter JSON | 8,064 | 8,105 | 8,196 | 1.01× |

Complete groups of 20 adjacent three-byte characters can cover at most
2.2% of the Chinese HTML fixture and 5.0% of Japanese HTML. This limits
the gain available from a fixed-width fast path on those documents.
The checks cover every valid three-byte code point, chunk transitions,
mutable tables, malformed byte tags, aliasing, and writes before traps.
Wago also checked complete documents against Go. The selected Wago
default matches the measured prefix module byte for byte.
[Triplet arithmetic samples](triplet-halfwords-arm64.tar.gz), [Prefix and bounded-run samples](triplet-prefix-arm64.tar.gz).

Use `AS_SIMD_UTF_FIXED_WIDTH=0` to select the previous decoder.
Replace the candidate list in these commands with
`plain triplet-reuse triplet-halves triplet-mixed triplet-early`
to reproduce the arithmetic sweep.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs arm64 "$engine" \
    triplet-control plain triplet-runs triplet-prefix
done
node corpora/utf-as/fixed-width/build.mjs arm64 v8 triplet-test
root=build/utf-fixed-width/triplets
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/utf-as/threshold/wago.go
json=../json-as/assembly/__benches__/payloads
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
export UTF_FIXED_BASELINE=triplet-control
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 triplet prefix' -- \
  sh corpora/utf-as/fixed-width/measure-two.sh arm64 "$json" "$wiki" \
  "$root/prefix-results" "$root/wago-build/wago" plain triplet-runs triplet-prefix
for suite in text files wiki; do
  inputs="$json"
  if [ "$suite" = wiki ]; then inputs="$wiki"; fi
  node corpora/utf-as/fixed-width/report.mjs arm64 "$suite" "$inputs" "$root/prefix-results" '' \
    plain triplet-runs triplet-prefix
done
```

## Reproduce

Use AssemblyScript 0.28.20 and utf-as revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Locate the HTML fixtures
under `assembly/__benches__/fixtures/simdutf` in the sibling utf-as checkout.
The reporter verifies each fixture and Wasm digest against the captured
measurements. Build the [Wago UTF runner](../threshold#reproduce) against
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs x64 "$engine"
done
node corpora/utf-as/widen-loads/check-prefix-shape.mjs ../utf-as
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
json=../json-as/assembly/__benches__/payloads
out=build/utf-fixed-width/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 fixed-width runs' -- \
  sh corpora/utf-as/fixed-width/measure.sh x64 "$json" "$out" "$WAGO_RUNNER" plain three reload auto
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete multilingual HTML' -- \
  sh corpora/utf-as/fixed-width/wiki.sh x64 "$wiki" "$out" "$WAGO_RUNNER" plain three reload auto
node corpora/utf-as/fixed-width/report.mjs x64 text "$json" "$out" '' plain three reload auto
node corpora/utf-as/fixed-width/report.mjs x64 wiki "$wiki" "$out" '' plain three reload auto
```

To verify the committed samples, use `corpora/results hub-utf-fixed-` in
place of `"$out" ''`. The build compares every three-byte code point with
Node, tests mixed prefixes, and compares the previous decoder's
observable output before overlap and bounds errors.

The exploratory M4 receipts can be verified with the ARM64 builds and
`report.mjs arm64 wiki`, the fixture directory, and
`corpora/results arm64-utf-fixed- plain three reload three-two early-three`.
