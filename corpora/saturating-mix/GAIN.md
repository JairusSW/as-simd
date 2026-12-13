# Saturating SIMD gain

Widened PCM and luma gain stages often finish with a saturating
narrow. For gains of 2, 3, and 4, the transform can accumulate
the input at the original lane width with saturating addition.
Each partial sum moves in the same direction, so reaching a
limit early gives the same result. Signed gains of −1 and −2
use saturating negation first, including at the signed minimum.

The rule recognizes literal shifts, wide multiplies, and
widening multiplies. The two halves must use the same captured
input and agree on the coefficient and lane signedness. A saved
coefficient is reused only at the same lane width. The rewrite
keeps that local assignment and its order relative to a trapping
input load. A build with `AS_SIMD_SATURATING_GAIN=0` isolates the
pass.

The corpus covers all 65,536 signed halfword values for each
PCM operation and all 256 luma values. The build checks the
emitted narrow instructions, unsafe coefficient reuse, overlap,
traps, and preceding writes.

```sh
npm run build:transform
arch=arm64
root=build/saturating-gain
sh corpora/saturating-mix/gain-build.sh "$arch"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: saturating SIMD gain' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
    "$root/results-$arch" "$root/wago-build/wago" --saturating-gain
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results-$arch"
```

## M4 Max throughput

At 1 MiB, the automatic rates below are MiB/s of input.
Multipliers compare with plain SIMD. The JavaScript comparisons
use separate matched pairs with the previous as-simd control.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM ×2 | 55,934 (1.49×) | 67,477 (1.82×) | 39,414 (1.63×) |
| PCM ×4 | 48,959 (1.27×) | 72,714 (1.70×) | 38,026 (1.53×) |
| Luma ×3 | 48,474 (1.72×) | 66,399 (1.89×) | 38,318 (1.66×) |
| PCM ×−2 | 49,425 (1.72×) | 70,810 (1.82×) | 41,018 (1.77×) |

At 64 KiB, speedups over plain SIMD ranged from 1.40× to 2.68×.
The automatic and handwritten modules compiled with the transform
are byte-identical on all three runtime profiles. Their observed
timing ratios ranged from 0.88× to 1.05×. The M4 ran on AC power
with background virtualization and indexing.

Extract the archive and point the report command at the extracted
`results-arm64` directory to replay the summaries.
[Both sizes and all comparisons](gain-results/arm64.jsonl),
[raw samples and module hashes](gain-results/arm64.tar.gz).

## SIMD-free saturating self-adds

For two or four times a captured value, the SIMD-free transform
shifts eight byte lanes or four halfword lanes per integer word.
It masks the bits that would otherwise spill into adjacent lanes
and uses the discarded bits to choose the saturation limit.
A signed gain overflows when the discarded bits disagree with
the result's sign. The matcher recognizes ordinary
`add_sat(x, x)` and two levels of the same self-add with inert
reads of the captured input.

At 1 MiB on M4 Max, input throughput was:

| Kernel and runtime | Native SIMD | Direct polyfill | Previous optimizer | New packed |
| --- | ---: | ---: | ---: | ---: |
| PCM ×4, V8 | 53,261 | 137 | 5,120 | 9,887 |
| PCM ×4, JavaScriptCore | 52,594 | 169 | 7,601 | 10,417 |
| PCM ×4, Wago | 24,554 | 111 | 4,478 | 8,643 |
| Luma ×4, V8 | 56,973 | 136 | 9,710 | 18,439 |
| Luma ×4, JavaScriptCore | 55,155 | 167 | 10,215 | 18,547 |
| Luma ×4, Wago | 24,013 | 112 | 6,357 | 13,208 |

Rates are MiB/s of input, combined from both module orders.
The JavaScript variants use separate pairs against the same
previous optimizer. Across both sizes, quadrupling improved
1.37–2.08× over the previous optimizer and 1.18–1.63× over
handwritten SWAR in direct comparisons. Unsigned doubling
improved 9–19% against the previous optimizer. Signed doubling
lost 9–19% and retains the previous schedule by default.
The shipping ARM64 speed profiles use the timed function bodies
for the other three kernels. Set `AS_SIMD_WORD_SATURATING_GAIN=0`
to isolate the change or use `all` to reproduce the experiment
including signed doubling.

The builds check every PCM and luma input value, strict SIMD-free
validation, overlap, and writes before traps. The M4 ran on AC
power with background VM and indexing activity.
[All rates](word-gain-results/arm64.jsonl),
[raw samples and module hashes](word-gain-results/arm64.tar.gz).

```sh
npm run build:transform
arch=arm64
root=build/word-gain
sh corpora/saturating-mix/word-gain.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed saturating gain throughput' -- \
  sh corpora/saturating-mix/word-gain.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results/$arch"
```

## Widened gains without SIMD

The SIMD-free transform also recognizes the original widen,
scale, and saturating-narrow pattern. A matched gain of 2, 3,
or 4 becomes saturating addition before the fallback allocates
intermediate vectors. The rule checks both halves and accepts
constant shifts, literal multipliers, and named splats. Private
constant aliases may be eliminated. Live aliases and programs
that read fallback scratch words keep the wider operations.
Straight-line helpers that match can be expanded into the
packed store at the caller.

At 1 MiB on M4 Max, throughput in input MiB/s was:

| Kernel | V8 native / packed | JavaScriptCore native / packed | Wago native / packed |
| --- | ---: | ---: | ---: |
| PCM ×2 | 37,940 / 12,424 | 37,008 / 14,487 | 23,284 / 10,782 |
| PCM ×4 | 38,086 / 9,426 | 43,211 / 10,633 | 24,376 / 8,728 |
| Luma ×2 | 38,717 / 20,964 | 37,903 / 22,011 | 24,442 / 14,658 |
| Luma ×4 | 29,216 / 18,298 | 38,606 / 18,787 | 18,594 / 13,165 |

The previous SIMD-free transform still allocated intermediate
vectors for these sources. The new lowering improved 79–274×
over it across both sizes. In direct comparisons against the
handwritten SWAR source, the PCM and ×4 luma kernels gained
9–69%. The ×2 luma kernel reached 91–96% of handwritten
throughput. The host was on AC with background activity.

```sh
npm run build:transform
arch=arm64
root=build/word-widened-gain
export AS_SIMD_GAIN_SUITE=word-widened-gain
sh corpora/saturating-mix/word-gain.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: widened SIMD-free gain throughput' -- \
  sh corpora/saturating-mix/word-gain.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results/$arch"
```

Replay the capture by passing the archive's extracted
`results/arm64` directory to the report command.
[All comparisons](word-widened-gain-results/arm64.jsonl),
[raw samples and module hashes](word-widened-gain-results/arm64.tar.gz).

## Widened two-input mixes

The SIMD-free transform recognizes widened addition or subtraction
followed by saturating narrowing. It lowers this pattern to packed
byte or halfword saturation. Both halves must use the same operands
and matching signedness. Addition can reverse operands in the high
half. Subtraction must preserve their order. A widened sum used
elsewhere stays live. The sweep validates all byte pairs, halfword
saturation boundaries, unaligned spans, overlap, and partial writes
before traps.

The [mixed audio and luma kernels](word-widened-mix.ts) build as plain
SIMD, native as-simd, direct polyfill, previous SWAR lowering, and
automatic SWAR. A [handwritten SWAR build](word-widened-mix-hand.ts)
uses the same packed arithmetic through explicit word loads and stores.
Set `AS_SIMD_WORD_WIDENED_SATURATION=0` to isolate the rewrite.

```sh
npm run build:transform
arch=arm64
root=build/word-widened-mix
sh corpora/saturating-mix/word-widened-mix.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: widened two-input mixes' -- \
  sh corpora/saturating-mix/word-widened-mix.sh "$arch" measure \
    build/twitter.min.json "$root/wago-build/wago"
node corpora/saturating-mix/word-widened-mix-report.mjs "$arch" build/twitter.min.json
```

The M4 Max results are geometric means across the four kernels in
MiB/s of input. The native and SWAR comparisons use matched pairs
with both execution orders.

| Runtime | Input | Native as-simd vs. plain SIMD | Automatic SWAR vs. previous SWAR | Auto vs. handwritten SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 48,801 (1.24×) | 8,628 (145×) | 1.03× |
| JavaScriptCore | 64 KiB | 66,560 (2.29×) | 9,907 (136×) | 1.09× |
| Wago | 64 KiB | 24,546 (1.53×) | 7,283 (146×) | 1.02× |
| V8 | 1 MiB | 41,505 (1.07×) | 9,808 (160×) | 1.10× |
| JavaScriptCore | 1 MiB | 36,028 (1.24×) | 11,096 (147×) | 1.22× |
| Wago | 1 MiB | 26,513 (1.59×) | 7,903 (154×) | 1.01× |

At 1 MiB, Wago's automatic SWAR subtraction kernels each reached
0.98× handwritten SWAR. The large-buffer JavaScript native
geomeans remain below the 1.5× goal. The capture ran on AC with
Spotlight and virtualization active. AMD64-target builds passed the
same oracle and trap checks on ARM64. Timings are from ARM64.

The archived samples correspond to `0a15ae14`. Extract the archive
and pass its `arm64` directory as the report command's third argument.
[Per-kernel rates](word-widened-mix-results/arm64.jsonl),
[raw timing samples](word-widened-mix-results/arm64.tar.gz).
