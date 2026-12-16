# Addressing for SIMD buffer loops

Five programs process PCM mixes, PCM residuals, luma blends, bitmap difference
and RAID parity. The handwritten variants compute four vector results before
writing any of them. They vary the address induction while keeping the SIMD
operations and source data fixed.

- `cursor` increments every pointer and decrements a group count.
- `index` keeps the starting pointers fixed and shares one advancing index.
- `end` precomputes the end pointers and increments a negative byte displacement toward zero.
- `aligned` peels up to three vectors to align stores to a 64-byte boundary, then uses the cursor loop.

All variants preserve forward iteration order and check the full spans and
overlap before running the grouped loop. The fallback is the original loop.
The build compares outputs, tails, overlaps, unaligned addresses and partial
writes before traps against plain SIMD.

## Handwritten schedules

The 64 KiB rates are geometric means across the five programs. The two
columns for each engine come from the same paired comparison.

| Host | Runtime | Current as-simd, MiB/s | End-relative SIMD, MiB/s | Ratio at 1 MiB |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 43,931 | 29,495 | 0.94× |
| M4 Max | JavaScriptCore | 57,304 | 56,227 | 1.00× |
| M4 Max | Wago | 26,397 | 29,648 | 1.05× |
| Ryzen 7 7800X3D | V8 | 43,055 | 43,324 | 1.06× |
| Ryzen 7 7800X3D | JavaScriptCore | 43,529 | 42,976 | 0.97× |
| Ryzen 7 7800X3D | Wago | 25,935 | 23,296 | 0.91× |

The four handwritten modules used the same buffer phase in memory. The
allocator could place buffers at a different phase in the plain and
transformed modules. The M4 ran on battery with a background VM. Compare
the handwritten schedules directly to isolate address induction.
[M4 raw samples](hand-results/arm64), [Ryzen raw samples](hand-results/x64).

## Automatic schedules

The transform matches a single SIMD store with two or three loads from
distinct cursors. It computes four results before writing, advances the
original cursors to the start of the tail, and uses a shared negative
displacement within the grouped loop. It checks span bounds and
forward-write hazards before moving the cursors.

These 64 KiB rates are geometric means across the five programs, in
MiB/s. The JavaScript engines pair each module with its own control.

| Host | Runtime | Current as-simd | Handwritten end-relative | Automatic four-vector |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 44,578 | 30,268 | 31,300 |
| M4 Max | JavaScriptCore | 57,381 | 57,671 | 56,794 |
| M4 Max | Wago | 26,690 | 30,453 | 30,302 |
| Ryzen 7 7800X3D | V8 | 43,151 | 42,861 | 43,605 |
| Ryzen 7 7800X3D | JavaScriptCore | 43,523 | 42,226 | 43,147 |
| Ryzen 7 7800X3D | Wago | 25,814 | 23,400 | 21,826 |

The ARM64 Wago profile selects four vectors from 64 KiB upward. In the
full 24-program build, the five changed kernels averaged **28,904 MiB/s** at
64 KiB, up from 27,009 MiB/s with the prior transform and 19,988 MiB/s
with plain SIMD. At 1 MiB the mean rose from 32,702 to 34,106 MiB/s.
At 4 KiB, 16 KiB and one vector below the cutoff, the five-kernel means
stayed within 0.8% of the previous profile. The build compared exported
bodies and found only these five functions changed.
[Automatic M4 samples](auto-results/arm64),
[Automatic Ryzen samples](auto-results/x64),
[Full ARM64 Wago cohort](preset-results).

## Reproduce

Use the [pinned compiler and Twitter fixture](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
dir=build/buffer-addressing
sh corpora/buffer-addressing/build.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: buffer addressing schedules' -- \
  sh corpora/buffer-addressing/measure.sh "$arch" "$dir" build/twitter.min.json \
  "$dir/results" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$dir/results"
```

Use `arch=x64` for AMD64. The report verifies the two module orders,
the fixture and module hashes, and all nine timing samples. Rates are
MiB/s of source input, counting one vector per loop iteration.

Pass `auto` after the Wago runner path to compare the transform's
four- and eight-vector end-relative schedules against the handwritten
version. In an ordinary build, set `AS_SIMD_GROUPED_STORES=end4`
or `AS_SIMD_GROUPED_STORES=end8` to select either experimental schedule.
Both preserve the original cursors and count at the start of the tail.

To reproduce the full ARM64 Wago profile comparison, prepare its modules
with `sh corpora/buffer-addressing/build-preset.sh`. Under the host lock,
run `sh corpora/buffer-addressing/measure-preset.sh build/twitter.min.json
build/buffer-addressing/preset-results "$WAGO_STREAM_RUNNER"` and pass the
result directory to the same reporter. `AS_SIMD_END_INDEX=0` builds the
previous profile for comparison.

## Two-vector groups with end-relative addressing

The transform can combine end-relative addresses with two-vector load and
store groups. It loads both vectors from each input before writing the
pair. The complete-span guard preserves forward-safe overlap, and calls
whose memory access can trap keep the original order. The ARM64 Wago
default uses this schedule for eligible two-input PCM and byte operations
from 64 to 256 KiB. The three-input RAID loop keeps its existing schedule.

The full 24-program Wago build changed exactly four exported functions.
At 64 KiB on M4 Max, their geometric mean reached **31,775 MiB/s**, up from
**29,775 MiB/s** with the previous default, **20,455 MiB/s** with plain
SIMD, and **24,538 MiB/s** with the cohort's handwritten SIMD. Those are
gains of **6.7%**, **55%**, and **29%**, respectively. The full cohort
rose from 32,494 to 32,849 MiB/s. The affected programs stayed within 1%
of the previous default at the other measured sizes from 16 KiB to 1 MiB.

The isolated five-program sweep also varied the group width and the
load order within pairs. At 64 KiB, the forward four-vector experiment
reached 1.05× the Wago control, 1.00× on JavaScriptCore, and 0.67× on V8.
Groups of eight reached at most 0.88× the Wago control at the same size.
[Isolated sweep](pair-results), [complete Wago cohort](pair-preset-results).

```sh
npm run build:transform
arch=arm64
dir=build/buffer-addressing-pairs
sh corpora/buffer-addressing/build.sh "$arch" pairs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired buffer schedules' -- \
  sh corpora/buffer-addressing/measure.sh "$arch" "$dir" build/twitter.min.json \
  "$dir/results" "$WAGO_RUNNER" pairs
sh corpora/buffer-addressing/build-preset.sh pairs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired buffer cohort' -- \
  sh corpora/buffer-addressing/measure-preset.sh build/twitter.min.json "$dir/preset-results" \
  "$WAGO_RUNNER" pairs 16384 65520 65536 131072 262144 262160 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$dir/results"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$dir/preset-results"
```

Set `AS_SIMD_END_PAIRS=0` to make a matched control. The standalone
experiment builds this control by default. Set
`AS_SIMD_GROUPED_STORES=end4p` for the standalone schedule or
`end4pr` for descending order within each pair.

## Aligned interiors for byte maps

For a byte-wise map with disjoint source and destination spans, the
transform can handle the edges with full 16-byte vectors and run the
interior on aligned addresses. The edge stores can overlap the interior
stores because they compute the same bytes from unchanged inputs.
The guard checks bounds and a shared address phase modulo 16. Maps
with incompatible phases, partial overlaps, or trapping accesses use the
original schedule. The transform restores the live pointers and block
count after the fast path.

With all spans one byte off alignment, four-vector groups measured
these 64 KiB rates on M4 Max, in MiB/s of input.

| Engine | Brightness | Threshold | Luma blend | Bitmap difference |
| --- | ---: | ---: | ---: | ---: |
| JavaScriptCore | 72,863 → 100,057 | 72,731 → 101,258 | 54,676 → 61,704 | 54,643 → 61,751 |
| Wago | 34,104 → 38,732 | 34,051 → 39,084 | 31,916 → 28,482 | 31,486 → 28,182 |

At 1 MiB, the four JavaScriptCore gains ranged from 6% to 9%.
Wago's unary maps gained about 20%. The ARM64 JavaScriptCore profile
selects four-vector groups for qualifying maps at 64 KiB and above.
Wago uses the same schedule for single-input maps. The V8 timings
varied by size and operation, and those profiles retain their previous
disjoint-buffer schedule. The capture used AC power with background VM activity.
[Both phases and group widths](byte-alignment-results/arm64).

```sh
npm run build:transform
sh corpora/buffer-addressing/build-alignment.sh arm64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: aligned byte maps' -- sh -ec '
  for phase in 0 1; do
    out="build/byte-alignment/results/phase-$phase"
    AS_SIMD_BUFFER_PHASE="$phase" sh corpora/stream-cursors/measure-tiles.sh \
      arm64 build/twitter.min.json "$out" "$1" --byte-alignment 65536 1048576
  done
' sh "$WAGO_STREAM_RUNNER"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/stream-cursors/report-tiles.mjs \
    build/twitter.min.json "build/byte-alignment/results/phase-$phase"
done
```

Rebuild the pinned Wago runner to include the alignment suite. The
experimental profiles set `AS_SIMD_ALIGN_BYTE_MAPS` to `4` or `8` and
start at 512 bytes. Set it to `0` to disable the rule.

## Aligned interiors for PCM and floating-point maps

The same schedule recognizes pointwise halfword and word operations.
It proves the alignment shift preserves every lane boundary and
repeated vector constant. For example, PCM can shift by a multiple
of two bytes, an ordinary `f32x4` broadcast needs a multiple of four,
and the alternating sign mask used for conjugation needs eight.
The aligned path keeps the original arithmetic and rounding.

At 64 KiB on M4 Max, JavaScriptCore measured the following
control → aligned rates with four-vector groups, in MiB/s of input.
Each address phase is measured modulo 64 bytes.

| Kernel | Phase | Control → aligned |
| --- | ---: | ---: |
| PCM mix | 2 | 53,754 → 60,609 |
| PCM residual | 2 | 53,889 → 62,999 |
| PCM magnitude | 2 | 70,704 → 97,719 |
| Float gain | 4 | 72,093 → 99,449 |
| Float bias | 4 | 73,384 → 100,856 |
| Complex conjugation | 8 | 68,922 → 97,389 |

At 1 MiB JavaScriptCore gained 4–8% on these cases. Wago's
single-input cases gained 13–14% at 64 KiB and 19–20% at
1 MiB. Its two-input PCM cases slowed down. V8 results varied
by size and operation. The ARM64 defaults use four-vector groups
from 64 KiB for JavaScriptCore and single-input Wago maps.
The measurements used AC power with a background VM.
[Matched-phase results](lane-alignment-results/arm64).

For the wider-lane experiment, pass `lane` after the architecture
in `build-alignment.sh`, use `--lane-alignment` in the sweep, and
capture phases 2, 4, and 8 under one lock. Save the results under
`build/lane-alignment/results` and replay them with the same reporter.
`AS_SIMD_ALIGN_LANE_MAPS=4` or `8` selects an experimental width.
`AS_SIMD_ALIGN_LANE_MAPS=0` disables the alignment fast path.

### Different input and output phases

For single-input maps with a wider lane or constant period, the ARM64
JavaScriptCore profile aligns the destination even when the input has
a different phase. Wago prefers the destination and aligns the input
when the destination is already aligned or cannot be shifted by a
complete lane period. Both profiles keep the shared-phase requirement
for two-input maps. The disjoint-span and bounds checks apply to every
layout.

At 64 KiB on M4 Max, when the input was aligned and the destination
started four bytes later modulo 16, aligning the stores raised
JavaScriptCore PCM magnitude from **75,074 to 96,402 MiB/s** and
float gain from **73,944 to 95,421 MiB/s**. With the destination
already aligned, aligning the loads cut those JavaScriptCore rates
by 27–30%. On Wago, with the destination already aligned,
aligning the loads improved PCM magnitude and float gain by
8–9% at 1 MiB. The one-sided two-input schedules frequently lost
throughput. The M4 capture ran on AC power with background activity.
[Load- and store-alignment samples](alignment-anchor-results/arm64).

Build with `sh corpora/buffer-addressing/build-alignment.sh arm64 anchor`
and rebuild the pinned Wago runner. Use the commands above with
`--alignment-anchor`, saving the captures under `build/alignment-anchor/results`.
Set `AS_SIMD_BUFFER_PHASE` and `AS_SIMD_OUTPUT_SKEW` to 0 and 4,
4 and 12, 4 and 4, or 8 and 8. The reporter verifies both actual
address phases. `AS_SIMD_ALIGNMENT_ANCHOR=store` or `load` selects the
corresponding experimental policy.

### Exact in-place alignment

When the destination is exactly an input span, the short edge writes
cover only the bytes outside the aligned interior. This keeps the
interior's inputs intact until the corresponding vector is processed.
The span guard accepts exact aliases and rejects partial overlaps.
The scalar edge writes stay outside the SIMD interior loop.

At 64 KiB with the input and destination starting four bytes off a
64-byte boundary, the in-place comparison measured the following
control → aligned rates, in MiB/s of input on M4 Max.

| Runtime | PCM mix | Threshold | Float gain |
| --- | ---: | ---: | ---: |
| V8 | 44,279 → 58,068 | 69,163 → 88,885 | 69,790 → 89,209 |
| JavaScriptCore | 47,497 → 55,706 | 63,920 → 93,558 | 63,344 → 89,410 |
| Wago | 31,358 → 27,993 | 36,292 → 38,235 | 36,404 → 38,338 |

At 1 MiB, qualifying V8 and JavaScriptCore cases improved by 24–36%.
The ARM64 defaults use the in-place path from 64 KiB. V8 requires an
exact alias to select alignment. JavaScriptCore also supports disjoint
maps, and Wago uses in-place alignment for unary maps. The sweep
restores the first input before each timing round, then invokes the
kernel repeatedly in place. The M4 ran on AC power with background
VM activity. [Paired samples for three phases](alignment-in-place-results/arm64).

Build with `sh corpora/buffer-addressing/build-alignment.sh arm64 in-place`
and rebuild the pinned Wago runner. Use `--alignment-in-place` in the
sweep under the shared lock with phases 1, 4, and 8. Set the
same `AS_SIMD_BUFFER_PHASE` when replaying each capture.
`AS_SIMD_ALIGN_IN_PLACE=0` disables exact-alias alignment,
`1` permits it alongside disjoint alignment, and `only` requires it.

### Default profile across buffer layouts

On M4 Max, the geometric mean across ten byte, PCM, and floating-point
maps improved by the following ratios when writing in place at phase 4.
The comparison uses the default profiles at `3f3d02b5` and `be187b90`.

| Input size | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 65,520 bytes | 1.001× | 1.000× | 1.004× |
| 64 KiB | 1.257× | 1.283× | 1.024× |
| 1 MiB | 1.266× | 1.276× | 1.042× |

The geometric means for aligned buffers and disjoint buffers stayed
within 1.4% of the previous profile except for disjoint JavaScriptCore
at phase 4 and 64 KiB. That group measured 0.972×, with
`thresholdImage` at 0.752× in both run orders. The same kernel was
within 1% at 65,520 bytes and 1 MiB. In a follow-up batch the shipping
build reached 94,271 MiB/s, up from 74,431 MiB/s in the original
batch. Moving both disjoint edge writes before the loop reached
95,568 MiB/s and gave a 0.979× mean on the ten maps at that size
and phase. The transform keeps the original edge schedule. Both
batches ran on AC power with an active background VM.
[Raw samples from the default-profile sweep](alignment-selected-results/arm64).

Build with `sh corpora/buffer-addressing/build-alignment.sh arm64 selected`
using the `be187b90` transform and the pinned Wago runner above.
Pass `--alignment-selected 65520 65536 1048576` to the sweep under the
shared lock. For both the sweep and report, set `AS_SIMD_BUFFER_PHASE`
to 0 or 4. Set `AS_SIMD_OUTPUT_ALIAS=first-input` for in-place calls
and unset it for disjoint calls.

### Unary shifts and floating-point bounds

The ARM64 V8 and JavaScriptCore defaults also align lane-local
constant shifts and floating-point comparisons, minimums, and maximums
for single-input maps from 64 KiB upward. A shift by 40 bits within an
`i64x2` lane needs an eight-byte alignment adjustment, while an
`i16x8` shift needs a multiple of two bytes. The transform checks
every operation in the expression before applying the same adjustment.
The overlap checks include exact aliases, partial overlap, and
memory traps. The floating-point checks include signed zeros,
infinities, and NaNs.

At 1 MiB with an exact input/output alias and phase 8, the M4 Max
measured these rates in MiB/s of input. Each speedup is over the
same compiler profile with the unary rule disabled.

| Kernel | V8 | JavaScriptCore |
| --- | ---: | ---: |
| PCM attenuation | 65,769 (1.31×) | 67,552 (1.35×) |
| Float upper clamp | 67,225 (1.34×) | 67,698 (1.35×) |
| Float threshold mask | 66,766 (1.32×) | 67,668 (1.35×) |
| 64-bit counter shift | 67,008 (1.32×) | 67,092 (1.36×) |

At 64 KiB and phase 8, JavaScriptCore gained 34–44% with disjoint
buffers and 43–54% in place. With disjoint buffers aligned at phase
0, some 64 KiB V8 pairs measured 8–9% slower. At 1 MiB those pairs
were within 0.4%. The capture ran on AC power with an active VM.
The separate three-input parity experiment gained 12–19% with
disjoint inputs and destinations at 64 KiB, then lost 27–40%
when the destination also aliased another input. The default keeps
that kernel on its prior schedule.
[Raw unary samples](alignment-unary-results/arm64).

Build with `sh corpora/buffer-addressing/build-alignment.sh arm64 unary`.
Use `--alignment-unary 65520 65536 1048576` in the sweep under
the shared lock with phases 0, 2, 4, and 8 in both buffer layouts.
Pass an empty Wago runner argument. Use the same phase and alias
environment when replaying each capture. Set `AS_SIMD_ALIGN_UNARY_OPS=0`
to disable the extra rules in a regular build.

### One- and two-vector groups

The M4 Max sweep compared loops consuming one, two, and four vectors
per aligned group over ten byte, PCM, and floating-point maps.
Every width passed the overlap and trap checks. At 64 KiB and phase 4,
the geometric means relative to each runtime’s existing default were:

| Runtime and layout | One vector | Two vectors | Four vectors |
| --- | ---: | ---: | ---: |
| V8, disjoint | 1.01× | 0.88× | 0.92× |
| V8, in place | 0.73× | 0.95× | 1.00× |
| JavaScriptCore, disjoint | 0.71× | 0.88× | 1.00× |
| JavaScriptCore, in place | 0.73× | 0.93× | 1.00× |
| Wago, disjoint | 0.97× | 0.97× | 1.00× |
| Wago, in place | 0.96× | 0.98× | 1.00× |

V8’s single-vector schedule reached 1.05× at phase 4 and 1 MiB
with disjoint buffers. The smaller widths lost throughput in place,
and V8’s wider disjoint schedules were slower at both sizes.
The default continues to use four-vector groups for eligible layouts.
[Raw samples across all phases and layouts](alignment-width-results/arm64).

Use `sh corpora/buffer-addressing/build-alignment.sh arm64 width`
and pass `--alignment-width 65536 1048576` to the locked sweep with
the pinned Wago runner. Capture disjoint calls at phases 0, 1,
and 4, and set `AS_SIMD_OUTPUT_ALIAS=first-input` for in-place calls
at phase 4. Use the same environment for replay.
`AS_SIMD_ALIGNMENT_WIDTH=1` or `2` overrides the native group width.
`AS_SIMD_ALIGN_IN_PLACE=1` enables the disjoint schedule alongside
the exact-alias schedule for this V8 experiment.
## End-relative load pipelining on ARM64 Wago

The large-buffer loop keeps the end-relative cursor from the existing
schedule. It loads the first pair of the next group before retiring the
last pair of the current group. A separate exit path drains the final
group within the checked span. The existing span and overlap guards
preserve the original access order for calls that can trap or have
unsafe overlap.

The ARM64 Wago profile uses four-vector groups for unsigned rounded
byte average from 512 KiB and wrapping halfword subtraction from
1 MiB. It uses eight-vector groups for three-input bitwise reductions
from 512 KiB. Only three exported bodies changed in the 24-program
cohort. The build checked all outputs on V8, JavaScriptCore, and Wago,
then compared writes before traps and overlapping spans around both
cutoffs.

These are Wago input MiB/s on M4 Max with AC power and background VM
activity. Each arrow compares the previous and selected schedules in
the same rotated sweep. Each rate combines the medians from both
module orders. PCM residual enters the pipeline at 1 MiB.
[Width exploration](end-pipeline-experiment-arm64.tar.gz) ·
[Selected-profile receipts, hashes, and replay summary](end-pipeline-selected-arm64.tar.gz).

| Kernel | 512 KiB | 1 MiB | 2 MiB |
| --- | ---: | ---: | ---: |
| PCM residual | — | 36,593 → 38,229 | 35,609 → 37,381 |
| Luma blend | 33,194 → 33,553 | 36,381 → 36,974 | 34,448 → 34,967 |
| RAID parity | 27,982 → 31,368 | 26,488 → 27,130 | 26,078 → 26,346 |

At 1 MiB, the full selected cohort reached 2.97× plain SIMD and
1.46× handwritten SIMD in the geometric mean. All 24 programs met
or exceeded handwritten SIMD. RAID parity reached 1.42× plain SIMD,
and the other 23 programs reached 1.50×. Use
`AS_SIMD_END_PIPELINE=0` for the previous schedule, or `4` and `8`
to compare fixed group widths.

```sh
sh corpora/buffer-addressing/end-pipeline.sh build
sh corpora/json-as/digit-runs/build-wago.sh build/end-pipeline/wago-build corpora/stream-order/wago.go
sh corpora/buffer-addressing/end-pipeline.sh check
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Wago end-relative pipeline' -- \
  sh corpora/buffer-addressing/end-pipeline.sh measure
sh corpora/buffer-addressing/end-pipeline.sh report
```

## Compact ordered stores

`AS_SIMD_GROUPED_STORES=ordered4 AS_SIMD_ORDERED_COMPACT=1` uses the
destination cursor to end a four-vector group. Loads and stores stay in
program order. The 32-bit cursor advances by 64 bytes per backedge, and
each group uses Wasm memory offsets for its four iterations.

The compact schedule checks the page count instead of checking each
span. Below 4 GiB a cursor traps before it can wrap through the top of
memory. At 4 GiB the original loop handles wrapping accesses. The
generic unroller also retains its original loop at that boundary
because later compiler passes can fold a copied cursor add into a
nonwrapping memory offset. Tests compare the full-memory destination
and source wrap cases against stock SIMD. The corpus checks also cover
unaligned buffers, overlapping spans, and bytes written before a trap.

The tuned and experimental modules ran across the 24-program cohort in
both orders. Eight function bodies differed between the guarded ordered
and compact schedules. At 1 MiB the compact schedule achieved these
geometric mean ratios versus the tuned profile on those eight kernels.

| Host | Buffer phase | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: | ---: |
| M4 Max | 0 | 0.90× | 0.99× | 0.81× |
| M4 Max | 1 | 0.79× | 1.04× | 0.88× |
| Ryzen 5950X | 0 | 1.00× | 1.00× | 1.03× |
| Ryzen 5950X | 1 | 0.99× | 1.00× | 1.12× |

On Ryzen Wago at phase one, bitmap difference rose from 14,450 to
22,321 MiB/s and RAID parity from 13,123 to 18,657 MiB/s at 1 MiB.
The compact schedule beat the tuned profile for both functions in each
module order. The raw samples include both input sizes and placements.
[M4 captures](ordered-compact-results/d2dc1196/arm64) ·
[Ryzen captures](ordered-compact-results/d2dc1196/x64).

Build and replay with AssemblyScript 0.28.20 and the pinned Wago runner.

```sh
arch=arm64
root=build/ordered-compact
mkdir -p "$root"
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > "$root/input.json"
atock -t build -- sh -ec 'npm run build:transform; sh corpora/buffer-addressing/compact-ordered.sh build "$1"' _ "$arch"
atock -t bench -d 'as-simd: compact ordered stores' -- sh corpora/buffer-addressing/compact-ordered.sh measure "$arch" "$WAGO_STREAM_RUNNER"
sh corpora/buffer-addressing/compact-ordered.sh report "$arch"
```

To replay the archived samples, rebuild the `d2dc1196` profiles and
extract `samples.tar.gz` into `build/ordered-compact/results/$arch`.
The report verifies the hashes of the rebuilt modules and both run
orders against the samples.

### Shared end-relative cursor

`AS_SIMD_ORDERED_COMPACT=relative` moves the cursors to the tail before
entering the ordered loop. All memory operations use one signed byte
displacement from those end addresses. Adding 64 to the displacement
both advances the cursors and supplies the loop condition.

At 1 MiB, the geometric means across the eight changed kernels were:

| Host | Phase | V8 vs. compact | JavaScriptCore vs. compact | Wago vs. compact |
| --- | ---: | ---: | ---: | ---: |
| M4 Max | 0 | 0.99× | 1.06× | 1.18× |
| M4 Max | 1 | 0.96× | 1.06× | 1.14× |
| Ryzen 5950X | 0 | 1.00× | 1.01× | 0.79× |
| Ryzen 5950X | 1 | 1.00× | 1.00× | 0.79× |

The relative schedule stayed below tuned V8 on M4. It improved the
misaligned PCM magnitude and complex conjugation loops on M4 Wago, but
lost to the tuned profile on aligned buffers. AMD64 keeps the existing
schedules. The archive includes paired comparisons with stock and
handwritten SIMD, the tuned profile, and both ordered variants.
[M4 samples](ordered-compact-results/9e128644/arm64) ·
[Ryzen samples](ordered-compact-results/9e128644/x64).

To reproduce the comparison, set `AS_SIMD_ORDERED_RELATIVE=1` for the
`compact-ordered.sh` build, measure, and report commands above.

### ARM64 Wago unary maps

The ARM64 Wago profile uses relative ordering for signed 16-bit
magnitude and a single vector XOR with a loop-invariant operand. The
loop must process at least 64 KiB and its input and output must share a
nonzero phase modulo 16. Loads and stores stay in program order. At
4 GiB, a misaligned cursor traps on its last vector before it can wrap.
The boundary test compares all writes before that trap against stock
SIMD.

At 1 MiB, the two selected functions reached these rates on M4 Max.
Each ratio compares with the prior Wago profile.

| Shared phase | PCM magnitude | Complex conjugation |
| ---: | ---: | ---: |
| 1 | 51,530 MiB/s · 1.19× | 51,551 MiB/s · 1.19× |
| 2 | 50,993 MiB/s · 1.09× | 50,733 MiB/s · 1.31× |
| 4 | 50,403 MiB/s · 1.11× | 50,959 MiB/s · 1.30× |
| 8 | 50,542 MiB/s · 1.08× | 49,820 MiB/s · 1.07× |
| 15 | 51,489 MiB/s · 1.31× | 51,440 MiB/s · 1.31× |

Across those phases, the selected bodies reached 1.84–1.91× stock
SIMD and 1.32–1.34× handwritten SIMD. Both improved in both process
orders at 64 KiB and 1 MiB. The aligned case uses the existing schedule.
PCM subtraction had mixed results and remains an experiment.
[ARM64 relative map capture](ordered-compact-results/681bdf7d/arm64).

Set `AS_SIMD_ORDERED_RELATIVE_MAPS=0` for the prior profile. Set it to
`1` to reproduce the measured candidate, which also includes the
experimental PCM subtraction schedule. The default emits the exact
measured unary function bodies and retains the other 22 corpus bodies.

Build the `arm64` cohort and use the pinned payload and compiler from the
compact-order experiment above. To replay:

```sh
root=build/ordered-compact
capture=corpora/buffer-addressing/ordered-compact-results/681bdf7d/arm64
export AS_SIMD_COHORT_DIR="$root/relative-maps" AS_SIMD_COHORT_ALTERNATIVES=selected
export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
mkdir -p "$AS_SIMD_COHORT_DIR"
cp "$root/arm64/wago/plain.wasm" "$root/arm64/wago/hand.wasm" "$AS_SIMD_COHORT_DIR"
for profile in wago selected; do
  flag=0
  if [ "$profile" = selected ]; then flag=1; fi
  atock -t build -- env AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago AS_SIMD_ORDERED_RELATIVE_MAPS="$flag" \
    node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd -O3 \
    --exportRuntime --transform ./transform -o "$AS_SIMD_COHORT_DIR/$profile.wasm"
done
cp "$capture/manifest.json" "$AS_SIMD_COHORT_DIR/manifest.json"
tar -xzf "$capture/samples.tar.gz" -C "$AS_SIMD_COHORT_DIR"
for phase in 0 1 2 4 8 15; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/cohort/report.mjs arm64 \
    "$root/input.json" "$AS_SIMD_COHORT_DIR/phase-$phase" wago
done
```

### AMD64 Wago bitwise maps

The AMD64 Wago profile selects compact ordering for two-input AND-NOT
and three-input XOR updates that read the old destination. It applies
when the buffers share a nonzero phase modulo 16 and process at least
64 KiB. The same guards preserve traps, forward overlap, and remainders.
Set `AS_SIMD_ORDERED_BITWISE=0` to select the prior Wago profile.

At 1 MiB, the targeted build measured these input rates on Ryzen.
The ratios compare with the prior Wago profile.

| Shared phase | Bitmap difference | RAID parity |
| ---: | ---: | ---: |
| 1 | 20,681 MiB/s · 1.51× | 17,938 MiB/s · 1.47× |
| 2 | 21,168 MiB/s · 1.52× | 18,313 MiB/s · 1.50× |
| 4 | 21,792 MiB/s · 1.05× | 23,345 MiB/s · 1.08× |
| 8 | 24,114 MiB/s · 1.09× | 23,409 MiB/s · 1.05× |
| 15 | 21,467 MiB/s · 1.55× | 18,373 MiB/s · 1.46× |

At phases 1, 2, and 15, bitmap difference reached 2.31–2.44× stock SIMD
and 1.01–1.02× handwritten SIMD. RAID parity reached 2.18–2.25× stock
SIMD and 1.14–1.17× handwritten SIMD. The archive includes 64 KiB and
1 MiB, the aligned control, and both module orders. Exactly two exported
function bodies changed in the 24-program corpus.
[AMD64 bitwise profile capture](ordered-compact-results/487bfade/x64).

For replay, build the `x64` cohort as above and use the same payload.
Use AssemblyScript 0.28.20. The archived manifest pins the binaries,
including the control and selected modules.

```sh
root=build/ordered-compact
capture=corpora/buffer-addressing/ordered-compact-results/487bfade/x64
export AS_SIMD_COHORT_DIR="$root/bitwise" AS_SIMD_COHORT_ALTERNATIVES=selected
export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
mkdir -p "$AS_SIMD_COHORT_DIR"
cp "$root/x64/wago/plain.wasm" "$root/x64/wago/hand.wasm" "$AS_SIMD_COHORT_DIR"
for profile in wago selected; do
  flag=0
  if [ "$profile" = selected ]; then flag=1; fi
  atock -t build -- env AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago AS_SIMD_ORDERED_BITWISE="$flag" \
    node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd -O3 \
    --exportRuntime --transform ./transform -o "$AS_SIMD_COHORT_DIR/$profile.wasm"
done
cp "$capture/manifest.json" "$AS_SIMD_COHORT_DIR/manifest.json"
tar -xzf "$capture/samples.tar.gz" -C "$AS_SIMD_COHORT_DIR"
for phase in 0 1 2 4 8 15; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/cohort/report.mjs x64 \
    "$root/input.json" "$AS_SIMD_COHORT_DIR/phase-$phase" wago
done
```

## Ordered stores with constant offsets

An ordered group advances its cursors once per backedge. Each vector
uses constant Wasm load and store offsets and completes its store before
the next vector's loads. The complete-span check prevents address wrap.
This schedule works with overlapping buffers because it keeps the
original access order. Out-of-bounds spans run the original loop and
preserve partial writes before the trap. The build checks ordered groups
of four, eight, and sixteen vectors on all three runtime profiles.

The standalone 13-program ARM64 sweep measured 1.34× and 1.11× the
prior JavaScriptCore profile with four vectors at 64 KiB and 1 MiB.
Eight and sixteen vectors were near parity on JavaScriptCore. All
three widths were slower on V8 and close to parity on Wago.

`AS_SIMD_ORDERED_STREAMS=1` selects the four-vector schedule on ARM64
JavaScriptCore for PCM mix, PCM residual, luma blend, and bitmap
difference at 64 KiB and above. The 24-program module's function
comparison found exactly those four bodies changed. The table shows
their geometric mean ratios in paired runs on M4 Max.

| Input | vs. prior as-simd | vs. plain SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: |
| 64 KiB | 1.01× | 1.32× | 0.97× |
| 1 MiB | 1.03× | 1.00× | 1.00× |

At 1 MiB, bitmap difference reached 40,375 MiB/s and 1.15× the prior
transform. PCM residual and luma blend reached 0.96× and 0.98×.
The schedule remains opt-in. The captures ran on AC with virtualization
and Spotlight active. AMD64-target modules passed the same trap checks
on ARM64. The timing receipts are ARM64.

```sh
npm run build:transform
arch=arm64
root=build/ordered-streams
sh corpora/buffer-addressing/ordered.sh "$arch" build
sh corpora/buffer-addressing/ordered.sh "$arch" build-preset
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ordered SIMD streams' -- \
  sh corpora/buffer-addressing/ordered.sh "$arch" measure build/twitter.min.json "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ordered SIMD cohort' -- \
  sh corpora/buffer-addressing/ordered.sh "$arch" measure-preset build/twitter.min.json
node corpora/buffer-addressing/report-ordered.mjs "$arch" build/twitter.min.json
node corpora/buffer-addressing/report-ordered.mjs "$arch" build/twitter.min.json \
  "$root/results/$arch/preset" --preset
```

To replay, extract the sample archive and pass the extracted `arm64`
and `arm64/preset` directories to the corresponding reporters.
[Standalone rates](ordered-results/arm64.jsonl),
[full cohort rates](ordered-results/preset.jsonl),
[raw samples](ordered-results/arm64.tar.gz).
