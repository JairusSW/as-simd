# Thresholded morphology as packed bits

The source emits packed masks after a horizontal opening or closing,
or after testing a three-pixel neighborhood. For an ordered threshold,
minimum and maximum become AND and OR on the classification bits.
The mapping reverses for a less-than test such as `x < 32`.

`AS_SIMD_STENCIL_MASKS=bits` classifies the main vector and the
remaining bytes with SIMD. It joins the two masks into one integer
and evaluates the shifted stencil in GP registers. The `packed`
schedule combines the two halfword predicate vectors before one
byte-lane bitmask. Both schedules reuse the existing five-input
factoring for the opening and closing pattern.

The matcher proves that every read is a non-atomic vector load at a
constant offset from one local address in private Wasm memory32. It
loads the main 16 bytes and exactly as many trailing bytes as the source
stencil needs. It keeps the original store order. The checker uses a
scalar min/max oracle and verifies the final readable byte and writes
before a trap. The handwritten profile uses the same SIMD and GP split.

## M4 Max

These are input MiB/s for the signed halfword opening at 1 MiB.
Each column comes from its own pair. Parentheses show the speedup
against the named baseline.

| Runtime | vs. stock SIMD | vs. matched transform | vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 21,559 (1.31×) | 22,253 (0.96×) | 22,310 (1.17×) |
| JavaScriptCore | 18,655 (1.19×) | 18,437 (0.97×) | 18,655 (1.15×) |
| Wago | 12,675 (1.50×) | 12,675 (1.17×) | 12,675 (1.14×) |

Wago reached 1.42× stock SIMD at 64 KiB. The byte opening and
interleaved channel closing on Wago were within 3% of the previous
transform at 1 MiB. The three-neighbor byte test reached 0.59–0.86×
the previous transform across the three engines.
[M4 samples and build hashes](mask-results/arm64.tar.gz).

ARM64 Wago selects the bitwise schedule for halfword opening and closing
over five adjacent lanes. Set `AS_SIMD_STENCIL_MASKS=0` to recover the
previous schedule. The default emits the measured body for the halfword
case.

## Ryzen 9 5950X

Input MiB/s for the same signed halfword opening at 1 MiB, with speedup
from each paired measurement in parentheses.

| Runtime | vs. stock SIMD | vs. matched transform | vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 14,020 (1.27×) | 14,060 (0.95×) | 13,966 (1.34×) |
| JavaScriptCore | 13,744 (1.07×) | 13,753 (0.86×) | 14,141 (1.25×) |
| Wago | 10,604 (1.27×) | 10,604 (0.85×) | 10,604 (1.34×) |

The matched transform also led at 64 KiB in all three runtimes. The
x64 profiles keep that schedule by default.
[Ryzen samples and build hashes](mask-results/x64.tar.gz).

## Scalar tail experiment

`AS_SIMD_STENCIL_MASKS=mixed` classifies the main vector with SIMD and
classifies an exact two-, four-, or eight-byte trailing load with packed
integer arithmetic. Multiplication gathers the scalar comparison flags
before the same packed stencil combines them with the vector mask.

The M4 byte opening reached these rates at 1 MiB, in input MiB/s.

| Runtime | vs. stock SIMD | vs. matched transform | vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 16,371 (1.14×) | 17,048 (0.87×) | 16,443 (1.15×) |
| JavaScriptCore | 16,915 (1.22×) | 16,951 (1.01×) | 16,642 (1.33×) |
| Wago | 10,551 (1.35×) | 10,551 (1.10×) | 10,551 (1.17×) |

The Wago byte opening also reached 1.10× the matched transform at
64 KiB. The three-neighbor byte test improved over the two-SIMD-mask
schedule by 1.05× on Wago, 1.22× on V8, and 1.48× on JavaScriptCore at
1 MiB, while trailing the matched transform on all three runtimes.
[M4 scalar-tail samples and build hashes](mask-results/arm64-mixed.tar.gz).

ARM64 Wago selects the scalar tail for a five-lane unsigned byte opening
with a greater-than threshold below 127. The default emits the timed
byte-opening body, keeps the bitwise halfword schedule, and preserves the
control bodies for interleaved closing and the three-neighbor test.

On the Ryzen 9 5950X, the same byte opening reached 8,929 MiB/s on V8,
9,183 MiB/s on JavaScriptCore and 7,568 MiB/s on Wago in the matched
1 MiB pairs. Those are 0.52×, 0.52× and 0.55× the prior transform.
The x64 deployment profiles retain their existing schedules.
[Ryzen scalar-tail samples and build hashes](mask-results/x64-mixed.tar.gz).

## Reusing classification across blocks

`AS_SIMD_STENCIL_ROLL=1` classifies the next full block once and carries
its mask into the following iteration. `AS_SIMD_STENCIL_ROLL=4` loads
four independent blocks before evaluating four stencils in GP
registers. A span check verifies the reads and output writes before
the fast loop starts. The fast loop can write in place because its
two-byte outputs stay behind the next sixteen-byte input block.
Potential forward overlap, spans that could trap, and the final group
use the original loop. The last stencil reads only its original halo.

The rolling comparison builds stock SIMD, the shipping transform
profile, an independent four-block rolling AssemblyScript
implementation, and both automatic versions.

At 1 MiB, the four-block transform reached these geometric mean ratios
across the four kernels. The prior transform uses the same target
profile with rolling disabled.

| Host | Runtime | vs. stock SIMD | vs. prior transform | vs. handwritten rolling |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.50× | 1.18× | 1.04× |
| M4 Max | JavaScriptCore | 1.51× | 1.30× | 1.03× |
| M4 Max | Wago | 1.69× | 1.30× | 1.00× |
| Ryzen 9 5950X | V8 | 1.22× | 0.81× | 1.26× |
| Ryzen 9 5950X | JavaScriptCore | 1.11× | 0.82× | 1.22× |
| Ryzen 9 5950X | Wago | 1.33× | 0.79× | 1.21× |

At 1 MiB the byte opening reached **23,807 MiB/s on V8**, **24,487
MiB/s on JavaScriptCore**, and **14,861 MiB/s on Wago** in the M4 stock
pairs. These rates were 1.68×, 1.77×, and 1.82× stock SIMD. Wago matched
the handwritten four-block implementation across the four kernels
on average. It led by 4% on the two openings, while interleaved closing
and the three-neighbor test reached 0.96× and 0.98× handwritten.
[M4 samples and build hashes](mask-results/arm64-rolling.tar.gz) ·
[Ryzen samples and build hashes](mask-results/x64-rolling.tar.gz).

The initial ARM64 V8, JavaScriptCore, and Wago speed profiles selected the
four-block schedule for equally spaced five-tap unsigned byte and
signed halfword morphology, and for adjacent three-tap unsigned byte
extrema with packed mask output. Those ARM64 defaults matched the
timed four-block modules byte for byte. Set `AS_SIMD_STENCIL_ROLL=0`
to recover the pre-rolling schedule.

## Packing several output masks per store

`AS_SIMD_STENCIL_ROLL=packed` uses the same guarded four-block loop.
For byte inputs it joins three consecutive classification masks in
one integer, evaluates two stencils together, and stores a pair of
16-bit outputs with one 32-bit store. For halfword inputs it narrows
two classified vectors before each bitmask extraction, evaluates four
stencils together, and spreads the resulting bytes into one 64-bit
store. The output layout and the ordered tail remain the same.

In the emitted V8 halfword-opening loop, each four-block group goes
from four mask extractions and four stores to two extractions and one
store. The group still has four vector loads on ARM64. The existing
x64 schedule uses twenty vector loads for the four outputs, and the
packed version uses four.

| M4 Max runtime | Packed vs. stock SIMD | Packed vs. prior transform | Packed vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 1.75× | 1.16× | 1.03× |
| JavaScriptCore | 1.79× | 1.18× | 1.04× |
| Wago | 2.17× | 1.28× | 1.00× |

These are geometric means across the four kernels at 1 MiB. The M4
control uses the previous four-block rolling loop with separate
stores. The Ryzen control uses the existing x64 stencil schedule. In the
separate stock pairs the signed halfword opening reached 37,044 MiB/s
on V8, 36,959 MiB/s on JavaScriptCore, and 22,237 MiB/s on Wago.
[M4 samples and build hashes](mask-results/arm64-packing.tar.gz).

| Ryzen 9 5950X runtime | Packed vs. stock SIMD | Packed vs. prior transform | Packed vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 1.83× | 1.19× | 1.22× |
| JavaScriptCore | 1.70× | 1.18× | 1.12× |
| Wago | 1.99× | 1.18× | 1.29× |

The Ryzen halfword opening reached 23,897 MiB/s on V8, 26,743 MiB/s
on JavaScriptCore, and 18,737 MiB/s on Wago against stock SIMD at 1 MiB.
Each runtime favored packed output for all three five-tap shapes
against its prior transform at both measured sizes. Among the three-tap
cases, Wago also favored it on both hosts. JavaScriptCore and V8 kept
their prior three-tap schedules.
[Ryzen samples and build hashes](mask-results/x64-packing.tar.gz).

The ARM64 and x64 V8, JavaScriptCore, and Wago speed profiles now select
packed stores for those five-tap shapes. Wago also selects them for
the measured adjacent three-tap extrema. Each selected export matches
its timed packed body. The other exports retain the previous body.
Both architectures also passed the 24-program corpus checks with the
same native and SIMD-free module hashes.

## Rectangular filters

`AS_SIMD_STENCIL_ROLL=rows` recognizes a rectangular minimum or maximum
followed by a threshold and a packed mask store. It reduces each column
group across the input rows in SIMD, then classifies that vector once.
The GP loop combines horizontal neighbors by doubling the reduced
interval. Adjacent output masks share the same packed integer operations
and stores as the one-row schedule.
`rows-chain` uses a serial SIMD reduction across the rows instead of
independent pairs.

The pass requires the same horizontal offsets in every row and handles
two to five rows with three to nine taps across each row. Each row may
use an independent advancing pointer or a constant offset on a shared
pointer. Every input span and the output are checked before starting the
rolling loop. Forward overlap, possible traps, and the final halo use
the original code.

The corpus includes byte dilation and erosion and a signed halfword
depth mask. The four-input benchmark reports MiB/s using the length of
one row span, matching the base stream runner's rate convention.

The balanced reduction reached these geometric means across the four
1 MiB workloads.

| Host | Runtime | vs. stock SIMD | vs. prior transform | vs. handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 4.09× | 4.17× | 1.08× |
| M4 Max | JavaScriptCore | 3.86× | 3.88× | 1.01× |
| M4 Max | Wago | 3.21× | 3.12× | 0.91× |
| Ryzen 9 5950X | V8 | 3.13× | 3.00× | 1.22× |
| Ryzen 9 5950X | JavaScriptCore | 3.26× | 3.12× | 1.19× |
| Ryzen 9 5950X | Wago | 3.20× | 3.01× | 1.60× |

The 4×9 byte erosion reached 17,919 MiB/s on M4 V8 and 14,675 MiB/s
on Ryzen V8 in the stock pairs, or 6.75× and 5.06× stock SIMD.
[M4 samples and build hashes](mask-results/arm64-rows.tar.gz) ·
[Ryzen samples and build hashes](mask-results/x64-rows.tar.gz).

The ARM64 and x64 deployment profiles select this schedule for the
measured rectangular shapes with independent row cursors. V8,
JavaScriptCore and Ryzen Wago use the measured balanced schedule.
Both hosts passed the 24-program cohort with identical native and
SIMD-free module hashes before and after the default change.

`AS_SIMD_STENCIL_ROLL=rows-index` advances one shared byte offset in
the fast loop. It restores the input and output cursors before the
ordered tail. On M4 Wago it reached **3.78× stock SIMD**, **1.17× the
balanced schedule**, and **1.07× handwritten** across the four 1 MiB
workloads. The signed halfword depth mask reached 14,437 MiB/s,
4.59× stock SIMD and 1.11× handwritten. The indexed schedule led the
handwritten comparison on every fixture at both sizes. M4 Wago now
selects it for these shapes. The default build matched the indexed
benchmark module byte for byte.
[Shared cursor samples and build hashes](mask-results/arm64-rows-index.tar.gz).

## Reproduce

```sh
arch=arm64                    # x64 on Ryzen
out="build/stencil-masks/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- npm run build:transform
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out"
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: thresholded image stencils' -e 2m -- \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-masks "$revision" bits packed
node corpora/morphology-stages/report-masks.mjs "$out"
```

To compare the scalar-tail schedule on the same inputs, pass `mixed`
to the build and report scripts and include the two SIMD classification
schedules among the paired baselines.

```sh
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out" mixed
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: classify stencil tails using GP registers' -e 2m -- \
  env AS_SIMD_PAIRED_BASELINES='plain control hand bits packed' \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-mixed "$revision" mixed
node corpora/morphology-stages/report-masks.mjs "$out" "$out/results" mixed
```

```sh
out="build/stencil-roll/$arch"
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out" rolling
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: rolling stencil classification' -e 2m -- \
  env AS_SIMD_PAIRED_BASELINES='plain default hand' \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-roll "$revision" roll1 roll4
node corpora/morphology-stages/report-masks.mjs "$out" "$out/results" rolling
```

```sh
out="build/stencil-packing/$arch"
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out" packing
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: packed stencil output groups' -e 2m -- \
  env AS_SIMD_PAIRED_BASELINES='plain default hand' \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-packing "$revision" packed-roll
node corpora/morphology-stages/report-masks.mjs "$out" "$out/results" packing
```

```sh
out="build/stencil-rows/$arch"
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out" rows
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: rectangular packed stencil masks' -e 2m -- \
  env AS_SIMD_INPUT_SPANS=4 AS_SIMD_PAIRED_BASELINES='plain default hand' \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-rows "$revision" rows rows-chain
node corpora/morphology-stages/report-masks.mjs "$out" "$out/results" rows
```

```sh
out="build/stencil-rows-index/$arch"
atock -t test -- sh corpora/morphology-stages/build-masks.sh "$arch" "$out" rows-index
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: shared row cursor on Wago' -e 1m -- \
  env AS_SIMD_INPUT_SPANS=4 AS_SIMD_PAIRED_JS_ENGINES= AS_SIMD_PAIRED_BASELINES='plain default hand' \
  sh corpora/measure-paired-streams.sh "$out" morphology-stencil-rows-index "$revision" rows-index
node corpora/morphology-stages/report-masks.mjs "$out" "$out/results" rows-index
```
