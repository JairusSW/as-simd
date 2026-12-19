# Widening and supplementary UTF-8 decoding

This corpus builds the actual utf-as UTF-8-to-UTF-16 decoder at revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Its two exported transcoders
have identical signatures across profiles.

## Handwritten schedules

The ASCII schedules compare ordinary extension with explicit
zero-padding shuffles and with widened loads shared by the ASCII check and
the stores. The load-based variants use one pass over each ASCII group.
On Ryzen/Wago the widened loads were slower on the ASCII and Canada cases.
On M4 V8 the explicit byte shuffles were considerably slower than native
widening.

The supplementary schedules process multiple four-byte UTF-8 characters
together. The first version uses the decoder's existing end-of-code-point
mask. The second adds a GP dispatch check at entry and chooses between
two whole decoder variants. The third uses a GP entry check and a separate
SIMD prefix. It checks a 64-byte window and consumes 60 bytes, matching five
12-byte iterations of the original decoder. When the prefix ends, the
existing decoder resumes at that boundary. Bounds and overlap checks keep
the original path for buffers where grouping could change writes or traps.

| Runtime | All-supplementary text | Complete Twitter file |
| --- | ---: | ---: |
| Ryzen V8 | 2,258 → 6,833 | 10,406 → 9,881 |
| Ryzen JavaScriptCore | 2,090 → 5,328 | 10,862 → 9,655 |
| Ryzen Wago | 1,827 → 6,347 | 8,339 → 7,928 |
| M4 Max V8 | 4,062 → 8,563 | 11,085 → 11,019 |
| M4 Max JavaScriptCore | 4,141 → 9,767 | 10,720 → 10,847 |

Rates are MiB/s of UTF-8 input, comparing the existing transform with the
handwritten prefix. The dense fixture repeats `𐐷🎵🚀𠮷𝄞`. The M4 ran on
battery. The prefix still regresses some ordinary inputs on Ryzen.
[Ryzen V8](../../results/hub-utf-widen-node-four-prefix-synthetic-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-four-prefix-synthetic-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-four-prefix-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-four-prefix-synthetic-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-four-prefix-synthetic-forward.jsonl).

## Automatic supplementary prefix

The transform inserts a prefix into the installed decoder when the parsed
decoder, ASCII helper and table declarations match the pinned utf-as version.
Matching uses the three proven source bodies in one directory and accepts a
renamed or vendored package path. Sampled helper outlining uses the matched
path. Changes to any of those proven operations still disable the rewrite.
It checks the live lookup data and falls back if the destination can change
the lookup row. The ordinary decoder handles the remainder in the same call.
No source edits are required.

Set `AS_SIMD_UTF_SUPPLEMENTARY=1` to reproduce the original entry-only
schedule. The rule requires the pinned source, private Wasm32 memory and
SIMD support.

| Runtime | All-supplementary text, plain → automatic | Complete Twitter file, plain → automatic |
| --- | ---: | ---: |
| Ryzen V8 | 2,094 → 6,843 | 9,371 → 9,873 |
| Ryzen JavaScriptCore | 2,028 → 5,313 | 9,829 → 9,867 |
| Ryzen Wago | 1,853 → 6,783 | 8,168 → 8,096 |
| M4 Max V8 | 3,782 → 8,692 | 10,642 → 10,738 |
| M4 Max JavaScriptCore | 4,166 → 9,776 | 10,920 → 11,035 |

Rates are MiB/s of UTF-8 input from direct comparisons with plain SIMD.
Paired with the handwritten prefix on supplementary-only text, the
automatic build was within 1% on both V8 and JavaScriptCore hosts. On Wago
it moved from 6,371 to 6,764 MiB/s.
Against the existing transform, the ARM64 Canada, CITM catalog and Twitter
rates stayed within 2%. Ryzen JavaScriptCore lost about 16% on Canada and
9% on Twitter against that same baseline, so the x64 profile keeps the
prefix opt-in. [Ryzen V8](../../results/hub-utf-widen-node-auto-plain-synthetic-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-auto-plain-synthetic-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-auto-plain-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-auto-plain-synthetic-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-auto-plain-synthetic-forward.jsonl).

### Resuming at later runs

The decoder's existing continuation mask identifies windows that consist of
four-byte sequences. The transform uses it to enter the guarded SIMD loop
after ASCII or BMP text and to enter again on later runs. The fused version
subtracts `0x10000` once per code point. The result fits in 20 bits exactly
when the code point is supplementary and valid, and those same bits form
the two surrogates. The original outer loop resumes at the first window
with a different shape or an invalid point.

| Runtime | After an ASCII heading, plain → fused | Repeated runs, plain → fused |
| --- | ---: | ---: |
| Ryzen V8 | 2,254 → 6,440 | 2,746 → 6,048 |
| Ryzen JavaScriptCore | 2,167 → 4,980 | 2,542 → 4,922 |
| Ryzen Wago | 2,044 → 9,365 | 2,483 → 6,575 |
| M4 Max V8 | 3,999 → 8,923 | 2,942 → 7,482 |
| M4 Max JavaScriptCore | 4,527 → 10,924 | 2,892 → 8,118 |

Rates are MiB/s of UTF-8 input. The first fixture starts with a 4,352-byte
ASCII heading and then a 40 KiB supplementary run. The second alternates
272 ASCII bytes with 640 supplementary bytes. M4 ran on AC power. Its
Canada, CITM catalog and Twitter rates were within 2% of the prior ARM64
transform. The ARM64 V8 and JavaScriptCore profiles now use the packed
schedule below. Use `AS_SIMD_UTF_SUPPLEMENTARY=fused` for this earlier
schedule. Some Ryzen documents ran slower against the existing transform, including
Twitter on all three engines. Set the flag to `0` to disable the rule.
[Ryzen V8](../../results/hub-utf-widen-node-fused-plain-late-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-fused-plain-late-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-fused-plain-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-fused-plain-late-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-fused-plain-late-forward.jsonl).

### Packing with SIMD and GP registers

After reversing each four-byte sequence, the payload starts at bit positions
0, 8, 16 and 24 in its SIMD lane. Two masks and a shift join the bytes into
two groups. A standard signed halfword dot with coefficients 1 and 4,096
then joins the groups into a code point. Both groups fit in positive signed
halfwords. A shift-and-mask version joins the same groups without the dot.

The selected ARM64 JavaScript schedule computes the first 48 bytes in SIMD.
It loads the last 16 bytes as two GP words, validates the fields, and writes
the final 12 bytes. The last four input bytes still establish the boundary
of the original 60-byte group. The full-span and lookup-table guards stay
in place, including when the destination can alias a table.

These M4 Max rates are MiB/s of input for a 20 KiB supplementary-only
fixture. The handwritten prefix runs at entry and uses SIMD. The all-SIMD dot,
mixed, and all-GP variants all use the same guarded reentry point.

| Runtime | Plain SIMD | Handwritten prefix | Prior fused | SIMD dot | SIMD dot + GP | All GP |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 3,686 | 8,456 | 8,244 | 9,625 | 11,348 | 9,029 |
| JavaScriptCore | 3,840 | 9,503 | 10,117 | 11,531 | 15,246 | 8,459 |
| Wago | 2,129 | 7,700 | 7,454 | 8,224 | 7,609 | 5,398 |

The mixed build reached 1.36× the prior fused decoder on V8 and 1.52× on
JavaScriptCore. A long run after an ASCII heading reached 12,131 and
16,352 MiB/s, respectively. The three complete JSON documents stayed within
3% of the previous profile in paired comparisons. Wago favored the all-SIMD
dot on dense runs, while scattered supplementary text lost about 9%, so
the Wago profile keeps the existing default. The M4 ran on AC power with
desktop and virtualization activity. Each JavaScript column has a separate
paired comparison with the prior fused decoder. Wago timed the variants in
one process per order. [Raw samples](packing-results).

The same supplementary fixture on Hub's Ryzen 7 7800X3D ran as follows, in
MiB/s of input.

| Runtime | Plain SIMD | Handwritten prefix | SIMD dot | SIMD dot + GP | All GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 2,036 | 6,657 | 6,588 | 7,697 | 5,185 |
| JavaScriptCore | 2,004 | 5,103 | 8,697 | 7,409 | 4,124 |
| Wago | 1,844 | 6,508 | 8,949 | 6,878 | 3,521 |

V8 favored the mixed schedule. JavaScriptCore and Wago favored the all-SIMD
dot. An independent first sweep reproduced the all-SIMD dot gains over
the old fused decoder on all three engines. The x64 schedules remain
opt-in. Concurrent Go compiler activity appeared in Hub's host snapshots,
and small differences on the full JSON documents varied across pairs.
`AS_SIMD_UTF_SUPPLEMENTARY=dot` and `hybrid-dot` select the two schedules.

Use the pinned compiler, sibling utf-as checkout, payloads and Wago runner
from the instructions below. Test the selected schedule against the previous
fused decoder with `AS_SIMD_UTF_SUPPLEMENTARY=fused`. The build verifies
default Wasm identity and compares every supplementary code point with
Node, including late runs, malformed input, overlap and trapping spans.

```sh
npm run build:transform
arch=arm64
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/widen-loads/build-packing.sh "$arch"
atock -t bench -d as-simd-utf-packing -e 10m -- \
  sh corpora/utf-as/widen-loads/measure-packing.sh "$arch" "$payloads" \
  build/utf-packing/results "$WAGO_RUNNER"
node corpora/utf-as/widen-loads/report-packing.mjs "$payloads" \
  corpora/utf-as/widen-loads/packing-results "$arch"
```

Use `arch=x64` on Hub.

### Paired decoding windows on ARM64

The paired loop consumes 120 bytes across two original 60-byte
checkpoints. It validates seven SIMD vectors, two packed GP points,
and the final lookahead word before storing. If either window fails,
the original 60-byte loop restarts at the same input pointer.
The differential check covers malformed bytes around offsets 60,
120, and 240 as well as overlaps and memory traps.

On M4 Max, the paired variant measured the following in MiB/s of
UTF-8 input. Each arrow starts at the matched single-window build.

| Runtime | Supplementary only | After an ASCII heading | Chinese HTML |
| --- | ---: | ---: | ---: |
| V8 | 11,581 → 11,989 | 12,440 → 12,703 | 5,325 → 5,891 |
| JavaScriptCore | 15,685 → 13,912 | 16,685 → 14,820 | 6,497 → 6,342 |
| Wago | 9,510 → 11,077 | 10,081 → 11,769 | 4,232 → 4,787 |

The ARM64 Wago speed profile selects the paired loop. It gained
13.4% after a BMP heading and 5.5% on repeated runs. Wago’s
Twitter JSON rate fell 2.2% with pairing. At this stage V8 and
JavaScriptCore kept their single-window defaults. The capture was on AC power.
[Raw samples and per-input rates](../native-simdutf/results/groups-arm64).

Set `AS_SIMD_UTF_SUPPLEMENTARY_GROUP=single` to restore the
single-window schedule. For the paired comparison, build with
`AS_SIMD_UTF_NATIVE_CANDIDATES=groups` and use `--decoder-groups`
with the [batched UTF harness](../../../utf-as-v-simdutf.md#reproduce-the-default-profiles).
In the Wago runner, use `UTF_BENCH_NATIVE_BATCH=decode` and
`UTF_BENCH_LATE_RUNS=1` with `stock group-single-wago group-pair-wago`.
The Wago report takes the same `--decoder-groups` flag.

#### Interleaving SIMD and GP operations

The V8 speed profile now checks each 120-byte window with six SIMD
vectors and three GP words. It processes two vectors and then one GP
word at each stage of the load, packing, and store sequences.
The input validation and fallback checkpoints are
the same as those of the previous paired loop.

M4 Max rates in MiB/s compare the single window with three paired
schedules on the supplementary-only input:

| Runtime | Single window | Seven SIMD vectors | Six SIMD vectors | Six SIMD vectors, interleaved |
| --- | ---: | ---: | ---: | ---: |
| V8 | 11,434 | 11,596 | 13,233 | 13,589 |
| JavaScriptCore | 15,509 | 13,905 | 16,197 | 16,157 |
| Wago | 9,584 | 11,258 | 10,100 | 10,538 |

On V8 the interleaved schedule reached 14,649 MiB/s after an ASCII
heading and 12,147 MiB/s after BMP text, gains of 19% and 15%
over the single window. Chinese HTML improved 12% and Canada JSON
lost 2%. Interleaving also beat the schedule with the same SIMD
and GP split and grouped operations by 2.7% on supplementary-only
text. Wago retains the seven-vector schedule and JavaScriptCore
retains the single window. [Raw samples](../native-simdutf/results/group-split-arm64).

Set `AS_SIMD_UTF_SUPPLEMENTARY_GROUP=pair-mixed` for six SIMD
vectors with grouped operations, or `pair-interleave` to interleave
them. Build with `AS_SIMD_UTF_NATIVE_CANDIDATES=group-split` and
use `--decoder-group-split` in the comparison and report. For Wago,
append `group-pair-mixed-wago group-pair-interleave-wago` to the
paired-window runner’s module list.

## Automatic shuffle widening

The transform recognizes zero-padding shuffles that widen the low or high
half of a vector. It covers 8→16, 16→32 and 32→64-bit lanes, preserves
observable assignments used to produce a zero vector, and proves that
any reused zero local stays zero for the whole function.
Use `AS_SIMD_SHUFFLE_WIDEN=0` to preserve the original shuffle.

These paired runs compile identical shuffle-based source with the rule
disabled and enabled. Rates are MiB/s of UTF-8 input.

| Runtime | Complete Canada file | Complete Twitter file |
| --- | ---: | ---: |
| Ryzen V8 | 8,597 → 22,801 | 6,585 → 10,064 |
| Ryzen JavaScriptCore | 26,685 → 32,238 | 9,792 → 11,009 |
| Ryzen Wago | 16,367 → 19,850 | 7,647 → 8,359 |
| M4 Max V8 | 15,693 → 29,422 | 8,906 → 11,107 |
| M4 Max JavaScriptCore | 29,441 → 29,208 | 10,763 → 10,854 |

The upstream utf-as source already uses native widening. This rule restores
that operation when the source expresses it as a shuffle.
[Ryzen V8](../../results/hub-utf-widen-node-zip-auto-documents-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-widen-bun-zip-auto-documents-forward.jsonl),
[Wago](../../results/hub-utf-widen-wago-zip-auto-forward.jsonl),
[M4 V8](../../results/arm64-utf-widen-node-zip-auto-documents-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-widen-bun-zip-auto-documents-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20, the pinned
[json-as inputs](../../README.md#build-the-24-standalone-programs), and the
pinned sibling utf-as checkout. The build stages the handwritten variants
and checks every supplementary code point against Node. It also compares
malformed inputs, partial writes before traps, overlapping buffers,
and mutated lookup data. It verifies the automatic code shape, default
profile selection and rejection of changed source.

```sh
npm run build:transform
node corpora/utf-as/widen-loads/build.mjs
node corpora/utf-as/surrogate-mask/report.mjs ../json-as/assembly/__benches__/payloads \
  build/utf-widen-loads corpora/results widen
```

Build `corpora/utf-as/threshold/wago.go` with Wago at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_RUNNER` to its path.
On Hub, the following captures the first set. Repeat with one of
`four-byte`, `four-dispatch`, `four-prefix`, `zip-auto`, `auto-prefix`,
`auto-plain`, `auto-hand`, `fused` or `fused-plain` as the final argument
for the other sets. The intermediate placements use the two final
arguments `reentry adaptive`. Leave a handoff between independent reservations.
On the M4, use `arm64 arm64 ''` in place of `hub x64 "$WAGO_RUNNER"`.

```sh
dir=build/utf-widen-loads
payloads=../json-as/assembly/__benches__/payloads
atock -t bench -d 'as-simd: UTF decoder schedules' -e 10m -- \
  sh corpora/utf-as/widen-loads/measure.sh "$dir" "$payloads" "$dir/results" hub x64 "$WAGO_RUNNER"
```
## Sampled entry on AMD64

The AMD64 V8 and JavaScriptCore speed profiles can enter the
supplementary decoder before the ordinary mixed-width loop. The
entry checks the leading tags and, for an ASCII start, samples the
middle of a long input. It can copy a heading in complete 64-byte
ASCII blocks, then dispatch into the packed supplementary loop.
The unchanged mixed-width decoder handles the first unmatched
window. Bounds, overlap, and the two live lookup tables remain
checked before any speculative supplementary stores.

Ryzen 5950X throughput in MiB/s of UTF-8 input, paired against the
previous as-simd build. The V8 default interleaves SIMD and GP work
across two windows. JavaScriptCore uses one window at a time.

| Fixture | V8 previous → selected | JavaScriptCore previous → selected |
| --- | ---: | ---: |
| Supplementary | 1,850 → 7,625 (4.12×) | 1,657 → 7,611 (4.59×) |
| Supplementary after ASCII | 2,055 → 7,791 (3.79×) | 1,832 → 8,185 (4.47×) |
| Supplementary after BMP | 1,963 → 1,961 (1.00×) | 1,756 → 1,769 (1.01×) |
| Repeated short runs | 2,417 → 2,409 (1.00×) | 2,193 → 2,203 (1.00×) |

The first version put the entry check inside the mixed decoder and
slowed Twitter JSON by 7–10%. The isolated wrapper keeps the same
ordinary decoder body for both JS engines. Across three complete JSON
documents and four HTML documents, the isolated selections ranged
from 0.998–1.031× on V8 and 0.987–1.009× on JavaScriptCore.
Wago keeps its continuation-mask dispatch, which also finds runs
after BMP text. These are throughput comparisons against installed
utf-as with and without as-simd.
[Inline entry samples](entry-inline-x64.tar.gz) ·
[Isolated entry samples and Wasm](entry-cold-x64.tar.gz).

The checks cover every supplementary Unicode code point, malformed
bytes, mutable lookup entries, overlapping buffers, and partial writes
before a trap. Set `AS_SIMD_UTF_SUPPLEMENTARY=0` to restore the previous
AMD64 JavaScript decoder. Use the pinned utf-as source and the cached
HTML files whose hashes are listed in the capture. Refetching those
pages can produce different inputs.

```sh
export UTF_ENTRY_COLD=1
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/utf-as/widen-loads/entry.sh x64 build
  sh corpora/utf-as/widen-loads/entry.sh x64 qualify
  sh corpora/utf-as/widen-loads/entry.sh x64 runner
'
capture=$(mktemp -d)
tar -xzf corpora/utf-as/widen-loads/entry-cold-x64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
UTF_FIXED_ROOT="$capture" node corpora/utf-as/fixed-width/report.mjs \
  x64 late ../json-as/assembly/__benches__/payloads "$capture/results" '' plain cold cold-pair
```

## Sampled UTF-16 encoding on AMD64

The encoder checks the beginning, middle, and end of long inputs for
alternating surrogate tags. A match selects a loop that validates and
encodes eight pairs per step. The mixed packer uses one SIMD store and
two packed 64-bit stores. The vector packer uses the same UTF-8 byte
formula and two SIMD stores. Both variants leave the ordinary encoder's
Wasm instructions unchanged after label renumbering.

Ryzen 5950X rates below are MiB/s of UTF-16LE input. Each cell compares
the indicated schedule with the previous as-simd encoder. JavaScript
pairs run in separate processes for each schedule. Wago rotates all four
builds within each round.

| Fixture | V8 mixed | JavaScriptCore vector | Wago vector |
| --- | ---: | ---: | ---: |
| Supplementary | 890 → 5,907 (6.64×) | 1,062 → 7,298 (6.87×) | 496 → 6,994 (14.09×) |
| Supplementary after ASCII | 1,094 → 7,010 (6.41×) | 1,274 → 8,540 (6.70×) | 540 → 8,093 (14.99×) |
| Supplementary after BMP | 939 → 5,472 (5.83×) | 1,121 → 7,124 (6.35×) | 479 → 6,548 (13.68×) |
| Repeated runs | 1,593 → 8,574 (5.38×) | 1,900 → 11,037 (5.81×) | 974 → 7,921 (8.13×) |

For the dense supplementary fixture, the vector variant reached 4,408
MiB/s on V8, and the mixed variant reached 6,021 on JavaScriptCore and
4,621 on Wago. The three complete JSON and four HTML documents ranged
from 0.974–1.003× with V8 mixed, 0.990–1.004× with JavaScriptCore vector,
and 0.977–1.003× with Wago vector. JavaScriptCore vector and Wago vector
are enabled in the AMD64 speed profiles. The V8 mixed schedule remains
opt-in after a 4.5% loss on the ASCII-only fixture in its pair.
JavaScriptCore vector and Wago vector lost 3.7% and 1.4% on that fixture.

Use `AS_SIMD_UTF_ENCODE_SUPPLEMENTARY=entry-sampled` for the mixed packer,
`entry-sampled-vector` for vector packing, or `0` for the prior encoder.
The [capture](encode-entry-x64.tar.gz) contains the four builds, both
measurement orders, verified report tables, source revisions, and input
hashes. The correctness check exhausts supplementary code points and
compares malformed inputs, overlapping buffers, and partial writes
before memory traps.

```sh
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/utf-as/widen-loads/encode-entry.sh x64 build
  sh corpora/utf-as/widen-loads/encode-entry.sh x64 qualify
  AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8 node corpora/utf-as/native-simdutf/check-encode.mjs
'
atock -t build -- sh corpora/utf-as/widen-loads/encode-entry.sh x64 runner

payloads=../json-as/assembly/__benches__/payloads
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
atock -t bench -d 'as-simd: AMD64 sampled UTF-16 encoder' -- taskset -c 2 \
  sh corpora/utf-as/widen-loads/encode-entry.sh x64 measure "$payloads" "$wiki" build/utf-encode-entry/results

capture=$(mktemp -d)
tar -xzf corpora/utf-as/widen-loads/encode-entry-x64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
UTF_FIXED_ROOT="$capture" UTF_BENCH_ENCODE_ONLY=1 node corpora/utf-as/fixed-width/report.mjs \
  x64 late "$payloads" "$capture/results" '' plain sampled-mixed sampled-vector
```
