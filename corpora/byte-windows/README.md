# Overlapping byte windows

Each loop combines three neighboring input bytes for horizontal unsigned maximum, minimum or XOR parity. The plain SIMD and automatic variants compile the same AssemblyScript source. The handwritten version uses three overlapping 64-bit loads to reconstruct the three logical 16-byte vectors. A bounds check guards the fast path, with the ordinary sequence preserving individual load traps.

## Horizontal morphology with a runtime threshold

The [runtime fixtures](runtime-morphology.ts) write byte masks for a
three-tap dilation, a signed five-tap erosion, and a nine-tap dilation.
The transform hoists a common scalar broadcast after verifying that
the loop leaves the cutoff unchanged. It recognizes both threshold
comparisons combined with Boolean operations and thresholding after
an integer extremum. Its bounds and overlap checks keep the original
iteration order around writes that could affect a later read or trap.

The ARM64 speed profiles use SIMD trees on all three engines. AMD64
uses trees on V8 and Wago. AMD64 JavaScriptCore uses trees for three
or five taps and paired masks for nine taps. The paired path compares
each SIMD vector once and extracts its bitmask. It packs two vectors
and their right halo into a 64-bit GP register, applies four stages of
shifts and Boolean operations, then expands the two results for SIMD
stores. On Ryzen JavaScriptCore at 1 MiB the paired nine-tap schedule
was 1.21–1.24× the previous one-vector mask layout and 1.35–1.59× the
SIMD tree. The trees were faster on Ryzen V8 and Wago and on all
three M4 engines.

These are the 1 MiB nine-tap dilation results over both cutoffs and
alignments. The MiB/s column uses cutoff 95 and aligned buffers,
paired with stock SIMD. The selected AMD64 code matches the measured
functions. The V8 and Wago AMD64 rates are from the prior direct
capture of those same binaries.

| Host | Runtime | MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| Ryzen 5950X | V8 | 19,349 | 3.29–3.35× | 1.75–2.02× |
| Ryzen 5950X | JavaScriptCore | 15,436 | 1.77–1.88× | 1.31–1.51× |
| Ryzen 5950X | Wago | 12,923 | 3.25–3.45× | 2.15–2.28× |
| M4 Max | V8 | 27,103 | 1.99–2.00× | 1.53–1.57× |
| M4 Max | JavaScriptCore | 27,146 | 1.94–2.03× | 1.43–1.50× |
| M4 Max | Wago | 22,663 | 4.35–4.41× | 4.42–4.47× |

On AMD64 JavaScriptCore the three- and five-tap defaults were
1.12–1.33× stock SIMD and 0.82–1.08× handwritten SIMD at 1 MiB in the
prior capture. On Mac V8 the three-tap tree reached 1.08–1.25× stock
and 0.96–1.11× handwritten SIMD. The fixtures check all 256 cutoffs,
shared-memory fallback, overlap, exact read limits, and writes before traps. Set
`AS_SIMD_NATIVE_RUNTIME_MORPHOLOGY=0` to disable the automatic
runtime-threshold schedule.

```sh
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/byte-windows/runtime-morphology.sh x64 build
'
atock -t build -- sh corpora/byte-windows/runtime-morphology.sh x64 runner
atock -t bench -d 'as-simd: runtime morphology' -- taskset -c 2 \
  sh corpora/byte-windows/runtime-morphology.sh x64 measure
sh corpora/byte-windows/runtime-morphology.sh x64 report
```

Set `AS_SIMD_MORPHOLOGY_NATIVE_PAIRS=1` for the paired-mask schedule
comparison. Use `arm64` in place of `x64` and omit `taskset` on the Mac.
For the default comparison, set `AS_SIMD_MORPHOLOGY_DEFAULT=1` and
`AS_SIMD_RUNTIME_MORPHOLOGY_DIR=build/runtime-morphology/default/<arch>`
with the desired architecture. The `qualify` action checks the default
against the paired-mask comparison build in `build/runtime-morphology/<arch>`.

The [paired-mask archive](runtime-morphology-native-pairs.tar.gz)
contains exact modules, sample checksums, raw timings, and reports
for the two schedule sweeps and the direct ARM64 comparison. To replay
a report, extract the archive and copy `input.bin` from the corresponding
local build into the capture directory. Verify `INPUT-SHA256SUMS` and set
`AS_SIMD_RUNTIME_MORPHOLOGY_DIR` to the capture directory for the
`report` action. The [original Ryzen archive](runtime-morphology-ryzen.tar.gz)
contains the earlier one-vector mask and default comparisons.

### Runtime thresholds without SIMD

The SIMD-free pass accepts the matching lane intrinsics and generic
`v128` builtins. It biases signed byte order and broadcasts the cutoff's
low-bit adjustment once per call. Each 64-bit load produces eight
threshold flags, which the loop gathers into eight adjacent bits.
The paired schedule reuses the same reduced window for two output
words and expands their masks at the stores. The single-word
schedule reduces one output word at a time. As with the native
schedule, the transform proves the readable span, halo, destination
bounds, and overlap behavior before entering the loop.

The AMD64 speed builds select pairs on V8 and JavaScriptCore and
single words on Wago. AMD64 Wago uses a scalar tail. The packed tail
in the initial experiment disagreed with the native oracle on the
pinned Wago build. The final schedules passed Wago's native oracle
at both benchmark cutoffs, sizes, and alignments, plus cutoffs 0,
128, and 255.

These results cover nine-tap dilation on 1 MiB buffers aligned to
64 bytes at cutoff 95. MiB/s is paired with stock SIMD. The polyfill
ratios come from their own paired runs.

| Runtime | Optimized SWAR MiB/s | vs. stock SIMD | vs. direct polyfill |
| --- | ---: | ---: | ---: |
| V8 | 3,853 | 0.66× | 327.19× |
| JavaScriptCore | 3,952 | 0.47× | 303.76× |
| Wago | 2,648 | 0.81× | 306.03× |

Across three kernels, both alignments, and both cutoffs at 1 MiB,
the paired schedule was 1.12–1.27× the single-word variant on V8
and 1.16–1.42× on JavaScriptCore. The single-word variant was faster
for nine taps on Wago. Use `AS_SIMD_WORD_RUNTIME_MORPHOLOGY=0` to
disable the pass or `packed` and `pairs` to select a layout.

Set `AS_SIMD_MORPHOLOGY_SWAR=1` and a fresh
`AS_SIMD_RUNTIME_MORPHOLOGY_DIR` before running the build, runner,
measure, and report commands above. Run `qualify-swar` with the same
output directory to verify the defaults byte for byte and check the
generic `v128` spelling. The
[Ryzen SIMD-free archive](runtime-morphology-swar-ryzen.tar.gz)
contains the exact modules, fixture checksum, and raw paired samples.

## Thresholded rectangular morphology

The [rectangular mask fixtures](rectangular-mask.ts) compute three-row
dilation with five or nine horizontal taps and five-row signed erosion
with five horizontal taps. They compare ordinary SIMD loads to a common
cutoff and combine the masks. The handwritten baseline compares once
after finding the full rectangle's extremum.

The transform checks that the rows have matching tap offsets and that the
cutoff is invariant. It reduces each column to an extremum and compares
that result once, then carries reduced neighboring masks between groups.
The paired variant extracts the column masks, reduces two output vectors
in one 64-bit GP register, and expands them at the stores. The original
loop handles spans where load reordering could change an overlap or trap.

These are direct 1 MiB comparisons across two cutoffs and two alignments.
MiB/s uses cutoff 95 on aligned buffers in the stock SIMD comparison.

| Host | Runtime | Filter | Schedule | MiB/s | vs. stock SIMD |
| --- | --- | --- | --- | ---: | ---: |
| Ryzen 5950X | V8 | 9×3 dilation | SIMD tree | 14,702 | 6.89–8.03× |
| Ryzen 5950X | JavaScriptCore | 5×5 erosion | SIMD tree | 11,216 | 3.49–3.71× |
| Ryzen 5950X | Wago | 5×5 erosion | Paired masks | 5,878 | 2.86–3.57× |
| M4 Max | V8 | 9×3 dilation | SIMD tree | 21,702 | 7.28–7.56× |
| M4 Max | JavaScriptCore | 9×3 dilation | SIMD tree | 21,754 | 7.57–7.88× |
| M4 Max | Wago | 9×3 dilation | SIMD tree | 15,029 | 5.76–6.05× |

The ARM64 speed profiles and AMD64 V8 select four-vector SIMD trees.
AMD64 JavaScriptCore selects paired masks for nine horizontal taps.
On the 9×3 dilation, paired masks reached 11,585 MiB/s against the
four-vector tree and ran 1.26–1.48× as fast across placements and cutoffs.
AMD64 Wago selects paired masks for five rows, where the SIMD trees
were near stock throughput. On that five-row erosion the paired
schedule reached 1.72–2.16× the handwritten baseline.

Set `AS_SIMD_MORPHOLOGY_RECTANGULAR=1` and
`AS_SIMD_RUNTIME_MORPHOLOGY_DIR=build/rectangular-mask/<arch>` for the
build, runner, measure and report commands above. To verify the defaults,
also set `AS_SIMD_MORPHOLOGY_DEFAULT=1`, point the output to a fresh
directory, set `AS_SIMD_MORPHOLOGY_COMPARISON_DIR` to the measured build,
then run `build` and `qualify-rectangular`. To disable the optimization
or force a schedule, set `AS_SIMD_NATIVE_RECTANGULAR_MASK` to `0`,
`tree2`, `tree4`, or `packed-pairs4`.

The [rectangular capture](rectangular-mask-results.tar.gz) includes Wasm
modules, input hashes, raw samples, and reports for both architectures.
The fixture uses 256-byte row offsets in a contiguous synthetic buffer.
It checks the interior filtering kernel. Row padding and image boundaries
are handled by the caller.

## Rectangular extrema without SIMD

The [5×5 fixtures](rectangular-words.ts) use ordinary AssemblyScript SIMD
for byte dilation, byte erosion, and signed halfword peak detection.
The transform matches rectangular trees of integer minima or maxima over
independent row cursors. It reduces each column to a 64-bit GP word,
then builds the horizontal windows from overlapping smaller extrema.
The steady-state loop reads two words per row for each 16-byte result
and carries the overlapping intermediate words into the next block.

The fast loop checks each row's bounds and forward overlap. Short,
overlapping, or out-of-bounds runs use exact-width packed reads inside the
original iteration order. The store checks the high word first to preserve
writes made before a trap. Both paths avoid temporary vector allocation.
The matcher rejects incomplete rows and unconsumed loop declarations.

```sh
npm run build:transform
root=build/rectangular-swar
sh corpora/byte-windows/rows-swar.sh arm64 build
sh corpora/byte-windows/rows-swar.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/byte-windows/wago.go
sh corpora/byte-windows/rows-swar.sh arm64 check build/twitter.min.json "$root/runner/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 8 --owner 'as-simd: rectangular SWAR extrema' -- \
  sh corpora/byte-windows/rows-swar.sh arm64 measure build/twitter.min.json "$root/runner/wago"
node corpora/byte-windows/report-native.mjs "$root" build/twitter.min.json "$root/results" rows-wide-swar
```

The Wago build uses a serial vertical reduction. The balanced reduction
exhausted the pinned ARM64 compiler's GP registers. The handwritten
Wago variant outlines its column helper so it compiles. The check script
compares each profile against an independent per-pixel reference.

At 1 MiB on M4 Max, input rates and ratios span the three kernels.

| Engine | Automatic SWAR MiB/s | vs. direct polyfill | vs. handwritten SWAR | vs. plain SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1,001–1,017 | 91.9–92.5× | 1.01–1.04× | 0.38× |
| JavaScriptCore | 1,134–1,151 | 84.7–86.9× | 1.01× | 0.41–0.42× |
| Wago | 837–847 | 94.0–96.0× | 0.94–1.04× | 0.31–0.32× |

The rates for the JS engines use separate pairs for the plain SIMD,
direct polyfill, and handwritten comparisons. The 64 KiB results are
in the accompanying summary. The ARM64 speed profiles emit exactly the
measured modules for these 5×5 filters. Use `AS_SIMD_WORD_ROW_WINDOWS=0`
to recover the previous path. `balanced` and `chain` opt in to the two
reductions for other matched rectangular windows. The M4 ran on battery
with background virtualization and desktop activity. [Both sizes and all schedules](rectangular-swar-results/arm64-summary.jsonl),
[raw samples and host snapshot](rectangular-swar-results/arm64.tar.gz).

## Three-row extrema

For a three-tap integer minimum or maximum across several rows, the
transform first reduces each column. It then assembles the shifted
horizontal windows from the reduced vectors. The rolling schedules
load one vector per row for every output vector, down from three. The
paired schedule uses overlapping loads to reduce the shuffle count.
Both check every input span and keep the original loop for unsafe
overlap, short inputs, and the final vectors.

The AssemblyScript fixtures cover grayscale dilation and erosion and a
signed halfword peak filter with a 256-byte row stride. The handwritten
version carries the reduced column across groups of four. Use
`AS_SIMD_NATIVE_WINDOWS=rows-roll2`, `rows-roll4`, `rows-roll8`, or
`rows-pairs4` to select a schedule for ordinary SIMD source.

```sh
npm run build:transform
arch=arm64
engine=wago
input=build/twitter.min.json
out=build/row-windows/results-$arch
sh corpora/byte-windows/build-rows.sh "$arch-$engine"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: three-row extrema' -- \
  sh corpora/byte-windows/measure-rows.sh "$arch" "$engine" "$input" "$out" "$WAGO_WINDOW_RUNNER"
node corpora/byte-windows/report-native.mjs build/row-windows "$input" "$out" rows
```

Use the pinned compiler, payload and Wago runner described below.
Set `engine=v8` or `engine=jsc` for Node or Bun. Reported MiB/s counts
one output span per call.

At 1 MiB on M4 Max, the four-vector schedule reached
**36,701–39,459 MiB/s** on V8 (2.91–3.02× plain SIMD) and
**36,234–38,145 MiB/s** on JavaScriptCore (2.76–2.94×). Across
those six comparisons it stayed within 1.2% of the handwritten version
in separate paired runs. Wago's two-vector schedule reached
**21,464–21,835 MiB/s** (2.74–2.81× plain SIMD and 1.04–1.10×
handwritten). [M4 samples](row-results).

At 1 MiB on Ryzen, the four-vector schedule reached
**24,431–24,929 MiB/s** on V8 (1.91–1.93× plain SIMD) and
**18,703–21,472 MiB/s** on JavaScriptCore (1.49–1.66×). In the
direct comparisons with handwritten code it was 4–7% faster on
V8 and within 2% on JavaScriptCore. [Ryzen samples](row-results).

At 1 MiB on Ryzen Wago, four-vector groups reached
**18,191–18,590 MiB/s** (2.20–2.29× plain SIMD and
1.05–1.08× handwritten). [Ryzen Wago samples](row-results).

The x64 profiles and ARM64 V8 and JavaScriptCore select four-vector
groups for three-tap windows across multiple rows. ARM64 Wago
selects two-vector groups. These schedules start at
1 KiB. Use `AS_SIMD_ROWS_PROFILE=selected` for the measurements and
`rows-default` for the reporter to check the default builds.

In the M4 default builds at 1 MiB, V8 reached **39,482–40,558 MiB/s**
(2.88–3.12× plain SIMD), JavaScriptCore reached **40,000–40,404 MiB/s**
(2.85–2.98×), and Wago reached **20,815–22,088 MiB/s** (2.60–2.70×).
Wago beat the handwritten comparison by 3–6%. At the 1 KiB cutoff it
gained 20–22% over plain SIMD. [M4 default samples](row-default-results).

The Ryzen V8 default reached **24,735–25,622 MiB/s** at 1 MiB,
**1.93–1.99× plain SIMD** and **1.06–1.07× handwritten**.
The JavaScriptCore default reached **19,384–21,213 MiB/s** in the
plain SIMD pairs (**1.51–1.66×**) and **1.00–1.02× handwritten**
in separate comparisons.
The Wago default reached **18,647–19,120 MiB/s** at the same size,
**2.28–2.32× plain SIMD** and **1.03–1.09× handwritten**.
[Ryzen default samples](row-default-results).

### Wider rectangular windows

The `rows-tree2`, `rows-tree4`, and `rows-tree-load4` experiments
extend the same transformation to two through five rows and four
through nine horizontal taps. Each group reduces the input rows
in pairs, then reuses progressively wider horizontal windows.
The 5×5 fixtures cover the same byte and halfword operations as
the three-row build. The handwritten comparison carries one
column, pair and triple between iterations.

Export `AS_SIMD_ROWS_SUITE=rows-wide` before running the build and
measurement scripts above. The build directory becomes
`build/rectangular-windows`, and the reporter takes `rows-wide`
as its fourth argument. Rebuild the Wago runner to use its 5×5 oracle.

At 1 MiB on M4 Max, four-vector groups reached **23,036–23,512 MiB/s**
on V8 (8.17–8.27× plain SIMD) and **22,300–22,852 MiB/s** on
JavaScriptCore (7.95–8.05×). The paired handwritten comparisons
gave 1.26–1.28× on V8 and 1.32–1.35× on JavaScriptCore.
Wago reached **12,225–12,374 MiB/s**, **4.32–4.34× plain SIMD** and
**1.21× handwritten**. [M4 5×5 samples](rectangular-results).

Ryzen V8 reached **15,587–16,329 MiB/s** at 1 MiB, **3.33–3.49×**
plain SIMD and **1.16–1.17×** handwritten in direct pairs.
[Ryzen 5×5 samples](rectangular-results).

On Ryzen JavaScriptCore, four-vector groups reached
**12,553–12,814 MiB/s** at 1 MiB, **2.68–2.74× plain SIMD** and
**1.19–1.23× handwritten**. [Ryzen JavaScriptCore samples](rectangular-results).

On Ryzen Wago, the grouped variants reached **3,768–3,867 MiB/s** at
1 MiB. The handwritten rolling loop reached **8,508–8,577 MiB/s** and
plain SIMD reached **3,472–3,540 MiB/s**. [Ryzen Wago samples](rectangular-results).

Use `AS_SIMD_ROWS_PROFILE=single` with `AS_SIMD_ROWS_SUITE=rows-wide`
for the one-vector variant. Set `AS_SIMD_ROWS_DIR=build/rectangular-single`
in the build and measurement environments and use `rows-wide-single` in
the reporter. The schedule carries the same column and extrema values
between iterations as the handwritten rolling loop.
On Ryzen Wago at 1 MiB it reached **3,718–3,763 MiB/s**.
The existing transform reached **3,701–3,742 MiB/s** and the handwritten
loop reached **8,456–8,651 MiB/s**. The single-vector schedule remains
opt-in. [Single-vector samples](rectangular-single-results).

Use `AS_SIMD_ROWS_PROFILE=loop` and
`AS_SIMD_ROWS_DIR=build/rectangular-loop` to compare the single-vector
loop with a serial vertical reduction, a front-tested loop, and both
changes together. Pass `rows-wide-loop` to the reporter. The combined
variant emits the same steady-state Wasm instructions as the handwritten
loop for all three fixtures after accounting for local numbering and
the load and store alignment hints. The generated guard still checks
each source span and preserves the original loop for fallback and tails.

The `rows-tree1-chain-index` and `rows-tree4-index` schedules advance
one shared byte index in the steady-state loop. Each load and store
combines the index with an invariant row or destination base. The
original cursors and remaining block count are updated once before the
ordinary tail. The existing bounds and overlap checks protect both
the indexed loop and its carried vectors.

On M4 Max, the four-vector indexed loop gained **3.9–5.6%** on Wago
at 1 MiB, reaching **12,933–13,122 MiB/s** across the three 5×5
fixtures. It was **26–29%** faster than handwritten SIMD. V8 and
JavaScriptCore stayed within 1.2% of their four-vector controls at
both sizes. The AC-powered capture recorded background VM activity.
Both architecture builds passed overlap and trap checks. Both Wago
builds also matched an independent pixel-by-pixel oracle.
[M4 samples](rectangular-index-results/arm64).

A second M4 Wago capture used the default 1 KiB entry threshold.
The indexed four-vector loop gained **4.0–4.6%** at 1 MiB, reaching
**12,875–13,028 MiB/s**. At 64 KiB it gained **4.7–5.8%**, and at
the entry threshold it stayed within 1.2% of the control. The ARM64
Wago profile now emits this measured module. The AC-powered capture
recorded background Docker and VM activity.
[Default cutoff samples](rectangular-index-preset-results/arm64).

Set `AS_SIMD_ROWS_PROFILE=index`, `AS_SIMD_ROWS_SUITE=rows-wide` and
`AS_SIMD_ROWS_DIR=build/rectangular-index` to reproduce the comparisons
with the row build and measurement commands above. Pass `rows-wide-index`
to the reporter. The one- and four-vector controls keep their own
cursor for every row. Set `AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64` for
the default cutoff comparison.

The ARM64 profiles and Ryzen V8 and JavaScriptCore select four-vector groups for
these wider windows at 1 KiB and above. Use
`AS_SIMD_ROWS_PROFILE=selected` with `AS_SIMD_ROWS_SUITE=rows-wide`
and pass `rows-wide-default` to the reporter to check these builds.

The earlier M4 defaults reached **23,303–23,734 MiB/s**
(8.04–8.21× plain SIMD) on the JS engines and
**12,206–12,450 MiB/s** (4.30–4.37×) on Wago at 1 MiB.
[M4 default 5×5 samples](rectangular-default-results).

The Ryzen V8 default reached **15,711–16,123 MiB/s** at 1 MiB,
**3.32–3.41×** plain SIMD and **1.15–1.17×** handwritten in direct
comparisons. [Ryzen default 5×5 samples](rectangular-default-results).

### Shared loads for morphological gradients

A morphological gradient subtracts the local minimum from the local
maximum. With `rows-gradient2`, `rows-gradient4`, or `rows-gradient8`,
the transform proves that both use the same rectangle. It feeds each
loaded row vector into independent minimum and maximum reductions, then
carries both columns into the next group. The corpus covers unsigned
8-, 16-, and 32-bit pixels and checks that distinct minimum and maximum
windows keep their original code.

Export `AS_SIMD_ROWS_SUITE=rows-gradient` to build and measure the
gradient fixtures in `build/gradient-windows`. Pass `rows-gradient`
to the reporter and rebuild the Wago runner for its scalar gradient oracle.

At 1 MiB on M4 Max, four-vector groups reached
**18,440–18,640 MiB/s** on V8 (1.39–1.46× plain SIMD) and
**18,480–18,558 MiB/s** on JavaScriptCore (1.35–1.41×). Both were
within 2% of handwritten in direct pairs. Wago's two-vector groups
reached **15,456–15,978 MiB/s**, **2.37–2.44× plain SIMD** and
**1.26–1.28×** handwritten. [M4 gradient samples](gradient-results).

Ryzen V8 reached **14,320–14,798 MiB/s** at 1 MiB, **1.34–1.38×**
plain SIMD and **0.97–0.99×** handwritten. This profile still
uses its existing default for gradients.
[Ryzen V8 gradient samples](gradient-results).

On Ryzen JavaScriptCore the two-vector gradient improved on the prior
optimizer by about **6%** at 1 MiB. The four-vector schedule reached
**0.87–0.88× plain SIMD**. The JavaScriptCore profile retains the prior
gradient schedule. [Ryzen JavaScriptCore gradient samples](gradient-results).

Ryzen Wago's two-vector gradient reached **12,213–12,528 MiB/s** at
1 MiB, **1.91–1.96× plain SIMD** and **1.17–1.19× handwritten**.
It also gained 18–21% over plain SIMD on the 1 KiB inputs.
[Ryzen Wago gradient samples](gradient-results).

The `rows-gradient-stream4` and `rows-gradient-stream8` experiments
store each output once its next input column is ready. This
shortens the lifetime of the loaded values and the two extrema.
Set `AS_SIMD_ROWS_PROFILE=stream` to measure these schedules and
use `rows-gradient-stream` with the reporter.

ARM64 and x64 Wago select two-vector gradient groups from 1 KiB.
The confirmed default reached **15,611–15,967 MiB/s** at 1 MiB,
**2.43–2.52× plain SIMD** on M4. On Ryzen it reached
**11,543–12,269 MiB/s**, **1.82–1.93× plain SIMD** and
**1.09–1.15× handwritten**. The four-vector earlier-store
schedule stayed within 3.5% of the grouped schedule across the
three runtimes at 1 MiB. [Default samples](gradient-default-results),
[load/store schedule comparison](gradient-stream-results).

### Horizontal morphological gradients

When the same three neighboring pixels feed both extrema, the
transform carries the current vector across iterations and reuses
both shifted vectors for the min and the max. The fast loop uses one
new vector load, two shuffles, and one vector store per output vector.
It checks the full spans and leaves the final vector to the original
loop. The 8-, 16-, and 32-bit fixtures test overlap, writes before a
trap, and a negative case where the extrema cover different pixels.
Wago also checks the complete output against an independent Go reference.

The ARM64 Wago `-O3` profile selects four-vector groups from 64 input
vectors. At 1 MiB on M4 Max, the direct Wago comparisons were:

| Pixel width | Plain SIMD | Handwritten SIMD | Automatic SIMD | Automatic / plain | Automatic / handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| 8 bits | 12,609 | 20,029 | 24,869 | 1.97× | 1.24× |
| 16 bits | 13,008 | 21,259 | 25,392 | 1.95× | 1.19× |
| 32 bits | 12,959 | 21,433 | 26,532 | 2.05× | 1.24× |

All rates count MiB/s of one output span. At 64 KiB the four-vector
schedule reached 1.89–1.92× plain SIMD in Wago. At 1 MiB the rolling
schedule reached 0.87× plain SIMD on V8 and 0.92–0.93× on JavaScriptCore.
The machine ran on AC
with background VM activity. The
[archive](horizontal-gradient-results) includes both execution orders,
the host snapshots, and all three group widths at all three sizes.

```sh
npm run build:transform
export AS_SIMD_ROWS_SUITE=rows-gradient-horizontal AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64
root=build/horizontal-gradient
sh corpora/byte-windows/build-rows.sh arm64-v8 arm64-jsc arm64-wago
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago" corpora/byte-windows/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: horizontal gradients' -- sh -ec '
  for engine in v8 jsc wago; do
    sh corpora/byte-windows/measure-rows.sh arm64 "$engine" build/twitter.min.json "$1/results" "$1/wago/wago"
  done
' sh "$root"
node corpora/byte-windows/report-native.mjs "$root" build/twitter.min.json "$root/results" rows-gradient-horizontal
```

The Wago build compares the default with the measured
`AS_SIMD_NATIVE_WINDOWS=horizontal-gradient4` schedule byte for byte.
The 24-program ARM64 Wago cohort produced identical Wasm before and
after the default changed and passed the span-boundary checks.
To replay the original samples, extract
`horizontal-gradient-results/samples.tar.gz` and pass the extracted
directory as the reporter's third argument.

#### Shifted loads on ARM64 V8

The V8 `-O3` profile now loads the three overlapping vectors for each
of four output vectors before computing their minima and maxima.
This removes both shuffles from the rolling schedule. It uses the
same bounds and overlap checks and leaves the final iteration to
the original loop, which also refreshes any vector locals used
after the loop. The live-out fixture returns the last loaded pixel
and covers the exact end of a full group.

At 1 MiB the selected schedule measured **41,774–45,597 MiB/s**
on V8, **1.15–1.16× plain SIMD** and **1.15–1.17× the previous
V8 transform** in separate direct pairs. At 1 KiB it reached
**1.15–1.20× plain SIMD**. On JavaScriptCore the same schedule
reached **42,403–42,944 MiB/s**, within 2% of the existing
transform at 1 MiB. Wago's shifted-load schedule reached
**14,743–14,805 MiB/s** at 1 MiB. Wago's rolling schedule reached
**24,763–25,059 MiB/s** in the same batch, so Wago keeps it.
The host ran on AC with background VM and Docker activity.

Repeat the commands above with `AS_SIMD_ROWS_PROFILE=loads` and
`AS_SIMD_ROWS_DIR=build/horizontal-gradient-loads-tail`. Replace
the output directory and use `rows-gradient-horizontal-loads` as
the reporter mode. The build checks that the shipped V8 and Wago
profiles emit the same Wasm as their measured schedules.
[Raw samples and module hashes](horizontal-gradient-load-results).

### Wide horizontal gradients

The [wide gradients](wide-gradient.ts) find the range in up to nine
neighboring pixels. The transform shares three overlapping loads between
the minimum and maximum, combines overlapping subwindows, and carries
the right edge of each subwindow into the next group. The output span
and source halo are checked before the loop. The original loop finishes
the tail and handles possible traps and interfering overlaps.

On Ryzen 5950X, the automatic schedule produced these 1 MiB results
against same-source stock SIMD. JavaScriptCore's geometric mean across
the four kernels was 0.98× stock SIMD and 0.88× its current transform.

| Gradient | V8 MiB/s | V8 speedup | Wago MiB/s | Wago speedup |
|---|---:|---:|---:|---:|
| Nine-pixel grayscale | 16,845 | 1.68× | 8,697 | 1.68× |
| Seven-sample signed | 16,858 | 1.28× | 8,597 | 1.41× |
| Five-pixel depth | 21,729 | 1.23× | 11,329 | 1.39× |
| Five-pixel RGBA | 22,564 | 1.25× | 11,336 | 1.37× |

The [Ryzen capture](wide-gradient-results/x64.tar.gz) contains module
and input hashes, forward and reverse samples, and comparisons with
the previous transform and a handwritten balanced reduction.

At 1 MiB, the [one-byte-offset Ryzen capture](wide-gradient-results/x64-phase1.tar.gz)
averaged 1.31× the previous transform on V8 and 1.21× on Wago.
On M4 Max the [original-placement capture](wide-gradient-results/arm64.tar.gz)
averaged 1.10× the previous transform on V8, 1.10× on JavaScriptCore,
and 1.88× on Wago. M4 Wago's nine-pixel gradient reached 11,889 MiB/s,
2.42× the previous transform.

The default uses the new loop from 64 KiB on x64 V8 and on ARM64
and x64 Wago. It keeps the earlier schedule for smaller spans and
the remaining profiles. The explicit `horizontal-gradient-tree4`
profile can test the schedule on those engines.

```sh
arch=x64
root=build/wide-gradient
export AS_SIMD_ROWS_SUITE=rows-gradient-horizontal-wide
atock -t build -- env PATH="$PATH" GOTOOLCHAIN=go1.27.4 sh -ec '
  npm run build:transform
  sh corpora/byte-windows/build-rows.sh "$1-v8" "$1-jsc" "$1-wago"
  sh corpora/json-as/digit-runs/build-wago.sh "$2/runner-build" corpora/byte-windows/wago.go
' sh "$arch" "$root"
atock -t bench -d 'as-simd: wide horizontal gradients' -e 2m -- env PATH="$PATH" sh -ec '
  for engine in v8 jsc wago; do
    sh corpora/byte-windows/measure-rows.sh "$1" "$engine" corpora/applications/buffers.ts \
      "$2/results-$1" "$2/runner-build/wago" 65536 1048576
  done
' sh "$arch" "$root"
node corpora/byte-windows/report-native.mjs "$root" corpora/applications/buffers.ts \
  "$root/results-$arch" "$AS_SIMD_ROWS_SUITE"
```

For the one-byte-offset capture, export `AS_SIMD_BUFFER_PHASE=1`
before the measurement and report commands, and use a separate
results directory.

### Rectangular gradients

The [rectangular gradient fixtures](rectangular-gradient.ts) include
5×5 grayscale and 7×3 signed filters alongside 5×3 depth and
interleaved RGBA filters. The `rows-gradient-tree4` schedule first
reduces each vertical column to a minimum and maximum from the same
loads. It carries both streams across horizontal subwindows and
subtracts the two extrema at each output. The transform requires both
extrema to cover exactly the same rectangle. The original loop handles
overlap that could affect later reads and spans that could trap.

On M4 Max at 1 MiB, the four filters reached the geometric mean
speedups below. The [archive](rectangular-gradient-results/arm64.tar.gz)
includes paired samples against stock SIMD, the previous transform,
and handwritten balanced extrema.

| Runtime | Aligned vs. stock | One-byte offset vs. stock | Aligned vs. handwritten |
|---|---:|---:|---:|
| V8 | 2.88× | 3.03× | 2.85× |
| JavaScriptCore | 2.83× | 2.89× | 2.82× |
| Wago | 3.11× | 3.18× | 3.12× |

The aligned signed 7×3 filter reached 13,680 MiB/s on V8, 13,729
on JavaScriptCore, and 10,508 on Wago. All three ARM64 deployment
profiles select the schedule from 64 KiB. Their default builds match
the explicit schedule at that cutoff byte for byte.

On Ryzen 9 5950X, the geometric means at 1 MiB across the same four
filters and the two address placements were:

| Runtime | vs. stock SIMD | vs. handwritten SIMD |
| --- | ---: | ---: |
| V8 | 2.85–3.22× | 2.98–3.37× |
| JavaScriptCore | 1.88–1.94× | 1.98–2.04× |
| Wago | 1.91–1.97× | 1.91–1.99× |

In the aligned case, the signed 7×3 filter reached 12,984 MiB/s on
V8, 5,265 on JavaScriptCore, and 6,861 on Wago. The AMD64 profiles
select the schedule from 64 KiB. Wago selects it for up to three rows.
Its 5×5 grayscale filter ran at 0.97–1.01× stock SIMD across both
sizes and placements and keeps its previous schedule. The three
AMD64 builds of the 24-program cohort matched their previous versions
byte for byte.
[Verified Ryzen measurements](rectangular-gradient-results/x64.tar.gz).

Use the wide horizontal gradient commands above with
`AS_SIMD_ROWS_SUITE=rows-gradient-rectangular` and
`root=build/rectangular-gradient`. The suite compares stock SIMD,
a handwritten balanced reduction, and the previous transform. For
both placements, run the measurement and report commands with
`AS_SIMD_BUFFER_PHASE=0` or `1` and a separate results directory.

#### SIMD-free rectangular gradients

`AS_SIMD_WORD_GRADIENT=4` processes two vectors at a time with packed
64-bit words. Set it to `2` to process one vector per group. The first
min/max pair shares one packed ordering calculation. The loop then
carries the two extrema through the horizontal stages. When the lanes
are signed, it biases both extrema into unsigned order before
subtracting. Each high lane is at least its matching low lane, so the
subtraction cannot borrow across lanes. On private 32-bit memory, the
packed tail loads exactly within each vector window. It also handles
forward overlap or a possible trap, completing each block before
reading the next one. Shared memory and Memory64 retain the original
loop.

The ARM64 V8, JavaScriptCore, and Wago profiles select four words for
SIMD-free builds. At 1 MiB on M4 Max, the ranges below are the
four-filter geometric means at the two address placements.

| Runtime | vs. previous polyfill | vs. two words | Share of stock SIMD throughput |
| --- | ---: | ---: | ---: |
| V8 | 123.0–123.3× | 1.13× | 27–28% |
| JavaScriptCore | 99.5–101.9× | 1.10× | 26–29% |
| Wago | 130.7–132.2× | 1.05–1.06× | 35% |

Set `AS_SIMD_WORD_GRADIENT=0` to restore the previous polyfill.
[Verified M4 Max measurements](gradient-words-results/arm64.tar.gz).

On Ryzen 9 5950X, the same four filters at 1 MiB improved over the
previous polyfill by 135–182× in V8, 48.6–48.7× in JavaScriptCore, and
91.8–92.4× in Wago across the two address placements. Four words were
1.07–1.10× as fast as two. They reached 19–21% of stock SIMD throughput
in V8, 8.7–8.8% in JavaScriptCore, and 21.6–22.2% in Wago.
[Verified Ryzen measurements](gradient-words-results/x64.tar.gz).

The build emits the same AssemblyScript gradient loops for stock SIMD
and both packed schedules. The extrema are expressed directly in the
loop body.

```sh
arch=arm64
root=build/gradient-words
atock -t build -- env PATH="$PATH" GOTOOLCHAIN=go1.27.4 sh -ec '
  npm run build:transform
  sh corpora/byte-windows/gradient-words.sh "$1" build
  sh corpora/json-as/digit-runs/build-wago.sh "$2/runner-build" corpora/byte-windows/wago.go
' sh "$arch" "$root"
atock -t bench -d 'as-simd: packed rectangular gradients' -e 2m -- env PATH="$PATH" \
  sh corpora/byte-windows/gradient-words.sh "$arch" measure "$root/runner-build/wago"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE="$phase" node corpora/byte-windows/report-native.mjs "$root" \
    corpora/applications/buffers.ts "$root/results-$arch-phase$phase" rows-gradient-rectangular-words
done
```

## Wider min and max windows

The wider programs compute a five-pixel minimum, a seven-pixel
maximum, and a signed seven-sample maximum, using ordinary AssemblyScript
SIMD intrinsics. Integer minimum and maximum can combine overlapping
subwindows because a repeated lane has the same effect as a single lane.
A seven-lane window can combine two four-lane subwindows three lanes
apart. Four-lane subwindows combine two pairs two lanes apart.

`tree2` and `tree4` retain the vectors needed at each level between
groups and load one new vector per output. `tree-load4` seeds the first
level with two overlapping vector loads and then reuses the resulting
pairs. The handwritten implementation also seeds with two loads and
keeps its values across iterations, one output vector at a time.

The transform recognizes contiguous windows of three through nine lanes
and checks the full memory spans before reading ahead. The ordinary loop
handles the last few vectors, potentially trapping inputs and unsafe
overlap. The build checks exact spans, intermediate writes before a
trap, and live cursors. Wago also compares each output against a scalar
oracle.

```sh
npm run build:transform
arch=arm64
sh corpora/byte-windows/build-wide.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: separable SIMD windows' -- \
  sh corpora/byte-windows/measure-wide.sh "$arch" build/twitter.min.json \
  build/wide-windows/results "$WAGO_WINDOW_RUNNER"
node corpora/byte-windows/report-native.mjs build/wide-windows build/twitter.min.json \
  build/wide-windows/results wide
```

Build the [Wago window runner](wago.go) at the same revision as the
other native window runs. Set `arch=x64` for AMD64.

The default transform applies the wider rule at 1 KiB and above.
ARM64 Wago uses `tree2`. ARM64 V8 and JavaScriptCore and x64 engines use
`tree-load4` for the wider windows. The portable and x64 JavaScriptCore
profiles start at seven taps. The ARM64, x64 V8, and x64 Wago profiles
start at five. Use `AS_SIMD_NATIVE_WINDOWS=0` to isolate the prior
transform, or set the variable to a schedule name to force it.
Pass `--preset 256 1024 65536 1048576` after the runner path and use
`wide-default` with the verifier for the actual defaults. The preset
capture also builds and times the transform without target or engine hints.

At 64 KiB, the actual defaults produced these seven-lane unsigned
maximum rates, in MiB/s of input:

| Host | Runtime | Plain SIMD | as-simd default | vs handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 22,665 | 45,762 | 1.23× |
| M4 Max | JavaScriptCore | 23,629 | 46,164 | 1.57× |
| M4 Max | Wago | 6,055 | 23,378 | 1.33× |
| Ryzen 7 7800X3D | V8 | 16,579 | 32,195 | 1.15× |
| Ryzen 7 7800X3D | JavaScriptCore | 16,685 | 23,548 | 1.25× |
| Ryzen 7 7800X3D | Wago | 10,039 | 20,618 | 1.39× |

The no-hint build reached 43,919 MiB/s on V8, 47,548 MiB/s on
JavaScriptCore, and 20,165 MiB/s on Wago for the same kernel.
On Ryzen, that build reached 29,640 MiB/s on V8, 22,476 MiB/s on
JavaScriptCore, and 20,515 MiB/s on Wago. The JavaScript comparisons
with handwritten SIMD ran separately from the plain SIMD comparisons.
At 256 bytes, where the guard bypasses the wider loop, the M4
JavaScriptCore seven-lane maximum reached 0.90× plain SIMD in this run.
[Schedule comparisons](wide-results), [default and portable measurements](wide-default-results).

The three programs also build from the same source with SIMD disabled.
Both the regular fallback and packed-word build passed the independent
Wago oracle. The original 24-program corpus emitted identical Wasm
across all six architecture and engine profiles after this change.

```sh
asc=node_modules/.bin/asc
dir=build/wide-windows
"$asc" corpora/byte-windows/wide.ts --config none --disable simd -O3 --exportRuntime \
  --use HAND=0 --transform ./transform -o "$dir/swar.wasm"
AS_SIMD_TARGET=arm64 AS_SIMD_WORD_ARITHMETIC=1 "$asc" corpora/byte-windows/wide.ts \
  --config none --disable simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/swar-words.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$dir/swar.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$dir/swar-words.wasm"
AS_SIMD_WINDOW_SUITE=wide "$WAGO_WINDOW_RUNNER" "$dir" build/twitter.min.json check \
  227dfd64ddb3760ae8547eb69a27da38c6cd8676 plain swar swar-words
```

## Load reuse in indexed loops

The ARM64 V8, JavaScriptCore, and Wago speed profiles now recognize
single-row five- and seven-tap byte and halfword min/max loops written
with a vector index and immediate load offsets. The transform reuses
overlapping loads through the existing native window scheduler. The
ordered loop handles unsafe overlap and out-of-bounds spans.
Set `AS_SIMD_NATIVE_INDEXED_WINDOWS=0` for the prior transform or `1`
to try other supported contiguous layouts.

At 1 MiB on M4 Max, these are MiB/s per output span and speedups over
plain SIMD built from the same [indexed source](wide-indexed.ts).

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Five-tap unsigned byte minimum | 42,721 (1.52×) | 44,997 (1.67×) | 24,604 (1.97×) |
| Seven-tap unsigned byte maximum | 43,878 (2.10×) | 44,973 (2.03×) | 24,790 (2.64×) |
| Seven-tap signed halfword maximum | 43,338 (2.06×) | 44,525 (2.07×) | 24,354 (2.59×) |

The transformed loops reached 1.22–1.57× the handwritten rolling
filters at 1 MiB. At 64 KiB, the V8 five-tap minimum reached 1.44×
plain SIMD. The host ran on AC with an active VM and a concurrent
Wago build. The archive contains both execution orders, the host
snapshot, the timed source revision, and a summary.
[Archived samples](wide-indexed-results/arm64.tar.gz).

The build checks exact spans, overlap, and writes before traps. It
also compares the default Wasm byte for byte with the measured
opt-in variant. Use the pinned input and Wago runner from the previous
section. Extract the archive under `$root` to replay the existing
capture, or collect a fresh batch with the lock command.

```sh
npm run build:transform
root=build/wide-indexed-windows
sh corpora/byte-windows/build-wide-indexed.sh
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: indexed wide windows' -- \
  env AS_SIMD_WIDE_DIR="$root" sh corpora/byte-windows/measure-wide.sh arm64 build/twitter.min.json \
  "$root/results" "$WAGO_WINDOW_RUNNER" --indexed 65536 1048576
node corpora/byte-windows/report-native.mjs "$root" build/twitter.min.json "$root/results" wide-indexed
```

## Packed-word schedules for wider windows

With SIMD disabled, `AS_SIMD_WORD_WINDOWS=wide-tree` evaluates each
five- to nine-tap integer min or max with partial extrema shared across
the two packed words in the result. The `wide-load` schedule computes
two-tap extrema directly from overlapping loads before reusing them in
larger windows. Both schedules require contiguous lane offsets from a
single local cursor. They preserve the original load order at the
memory boundary and use the ordinary lowering with shared memory.

The corpus includes plain SIMD, the direct polyfill, the packed-word
control, both automatic schedules, and [handwritten SWAR](wide-swar-hand.ts).
It validates the scalar binaries with SIMD disabled and checks traps,
overlap, and output bytes against the plain SIMD build. The transform
suite also compares the SIMD-free scratch values after successful and
trapping stores. The Wago benchmark checks every result against an
independent scalar implementation before collecting samples.

Seven-lane unsigned maximum at 64 KiB, in MiB/s of input:

| Host and engine | Plain SIMD | Direct fallback | Packed control | Handwritten SWAR | Automatic overlapping loads |
| --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | 22,653 | 1,583 | 1,902 | 2,227 | 2,450 |
| M4 Max JavaScriptCore | 23,867 | 1,812 | 2,195 | 2,480 | 2,723 |
| M4 Max Wago | 6,164 | 1,379 | 1,784 | 2,248 | 2,324 |
| Ryzen V8 | 16,540 | 950 | 1,234 | 1,419 | 1,536 |
| Ryzen JavaScriptCore | 16,176 | 829 | 1,095 | 1,421 | 1,461 |
| Ryzen Wago | 10,031 | 737 | 1,156 | 1,378 | 1,429 |

The JavaScript columns use separate paired processes with opposite module
orders. In direct pairs against the packed control, overlapping loads gained
26% on M4 V8, 23% on M4 JavaScriptCore, and 30% on M4 Wago for this filter.
Ryzen gained 25% on V8, 35% on JavaScriptCore, and 24% on Wago.
Both schedules remain opt-in after regressions on the five-tap minimum.
The M4 was on AC with Docker and a virtual machine active. Hub recorded a
concurrent Go correctness test. [Samples and host snapshots](wide-swar-results).

Build with the compiler versions in the [corpus guide](../README.md).
Run the measurements under the shared timing lock on each host. Use
`x64` in place of `arm64` on Hub. Supply the corresponding
[Wago runner](wago.go) built against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
sh corpora/byte-windows/build-wide-swar.sh arm64-v8 arm64-jsc arm64-wago x64-v8 x64-jsc x64-wago
python3 ~/benchmark-lock.py --wait --owner as-simd-wide-swar -- \
  sh corpora/byte-windows/measure-wide-swar.sh arm64 build/twitter.min.json \
  build/wide-swar/results "$WAGO_WINDOW_RUNNER"
node corpora/byte-windows/report-native.mjs build/wide-swar build/twitter.min.json \
  build/wide-swar/results wide-swar
```

## Native SIMD load reuse

For four outputs, the native transform reuses the last vector from the previous
group and loads four new vectors. Two byte shuffles per output assemble the
shifted windows. The transform checks the full readable and writable spans
before loading ahead. It keeps the original ordered loop for forward overlap,
out-of-bounds spans and the last partial group. The build checks exact memory
boundaries, overlap in both directions, live loop cursors and writes before
a trap.

The x64 V8 and Wago profiles and the ARM64 profile now select this schedule.
The explicit ARM64 JavaScriptCore profile selects the paired schedule below
for medium-size byte extrema.
The fast path starts at 1 KiB of input, or 4 KiB on x64 Wago. On x64 JavaScriptCore,
the reusable-load variants were 19–26% slower at 64 KiB, so that profile keeps
the overlapping-load schedule. Use `AS_SIMD_NATIVE_WINDOWS=0` to isolate the
previous schedule.

### Horizontal maximum in the full cohort

Rates are MiB/s at 64 KiB per call. The two comparison pairs ran in separate
processes with opposite module order. The cohort columns are geometric means
of per-program speedups, over all 24 programs.

| Host and engine | Plain SIMD → scheduled | Previous profile → scheduled | 24-program speedup vs plain | Programs ≥1.5× |
|---|---:|---:|---:|---:|
| Ryzen V8 | 34,004 → 43,931 | 35,797 → 46,726 | 1.90× | 16 |
| Ryzen Wago | 16,018 → 25,657 | 21,531 → 25,657 | 1.88× | 19 |
| M4 Max V8 | 49,046 → 57,915 | 44,944 → 55,529 | 1.69× | 11 |
| M4 Max JavaScriptCore | 43,643 → 56,821 | 54,637 → 58,171 | 1.95× | 18 |

At 1 MiB, Wago reached **1.99×** across all 24, with 23 reaching 1.5×.
Horizontal maximum reached **29,579 MiB/s**, up from 17,295 MiB/s in plain SIMD.
The Ryzen V8 and M4 JavaScriptCore candidates also beat the cohort's
handwritten horizontal-maximum loop in both size classes. M4 ran on battery.
[Ryzen V8 control](../results/hub-window-cohort-control-node-forward-65536.jsonl),
[Ryzen V8 plain SIMD](../results/hub-window-cohort-plain-node-forward-65536.jsonl),
[Wago 64 KiB](../results/hub-window-cohort-wago-forward-65536.jsonl),
[Wago 1 MiB](../results/hub-window-cohort-wago-forward-1048576.jsonl),
[M4 V8](../results/arm64-window-cohort-plain-node-forward-65536.jsonl),
[M4 JavaScriptCore](../results/arm64-window-cohort-plain-bun-forward-65536.jsonl).

### ARM64 Wago profile

The explicit Wago ARM64 profile now selects four-vector reuse at 1 KiB.
At that size the three standalone filters gained 12–13% over the prior
profile, while the 256-byte runs stayed within 1%. At 64 KiB the same
schedules reached 2.41–2.47× the prior profile. The 4 KiB cutoff used by
x64 Wago gave similar large-buffer rates but skipped the 1 KiB gain.
[1 KiB sweep](../results/arm64-window-size-wago-forward-1024.jsonl),
[64 KiB sweep](../results/arm64-window-size-wago-forward-65536.jsonl).

Rates below measure horizontal maximum inside the full 24-program module.
They are MiB/s of input on M4 Max, combining medians from both orders.

| Input | Plain SIMD | Handwritten SIMD | Prior transform | Automatic | Cohort geometric mean vs plain SIMD | Cohort programs ≥1.5× |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 64 KiB | 12,399 | 17,304 | 12,532 | 29,974 | 2.19× | 12 of 24 |
| 1 MiB | 13,045 | 18,294 | 13,019 | 34,310 | 2.30× | 12 of 24 |

Across all 24 programs the new profile gained 3.8% at 64 KiB and 4.4% at
1 MiB over the prior transform. M4 ran on AC power. [64 KiB cohort](../results/arm64-window-cohort-wago-forward-65536.jsonl),
[1 MiB cohort](../results/arm64-window-cohort-wago-forward-1048576.jsonl).

The standalone tests also compare rolling and reloaded groups at two, four
and eight vectors, including the handwritten two-vector loop. At 64 KiB on
Ryzen, the automatic four-vector version beat that handwritten loop on all
three operations in V8 and Wago. The Wago maximum rose from 26,047 to
27,352 MiB/s. The x64 V8 paired comparisons against the same current transform
gave 1.04× for the handwritten loop and 1.17× for the automatic loop.
[Standalone V8](../results/hub-window-native-roll4-node-forward-65536.jsonl),
[Standalone Wago](../results/hub-window-native-auto-wago-forward.jsonl),
[Wago size sweep](../results/hub-window-size-wago-forward-1024.jsonl).

### Reproduce native schedules

Use the [pinned compiler and Twitter payload](../README.md#build-the-24-standalone-programs).
The native build and cohort build produce all checked-in benchmark configurations.

```sh
npm run build:transform
sh corpora/byte-windows/build-native.sh
sh corpora/byte-windows/build-native-cohort.sh
dir=build/window-native
python3 ~/benchmark-lock.py --wait --owner 'as-simd: full cohort with byte windows' -- \
  sh corpora/byte-windows/measure-native-cohort.sh "$dir/cohort" build/twitter.min.json hub "$dir/results"
node corpora/byte-windows/report-native.mjs "$dir" build/twitter.min.json "$dir/results"
```

Use `arm64` for an M4 capture. For the Wago cohort, build
[the stream runner](../stream-order#reproduce) and pass its path as the fifth
argument to the measurement script. To replay the layouts and short inputs,
run `measure-native-layouts.sh` and `measure-native-sizes.sh` with
`"$dir"` as the first argument. Their optional fifth argument is the path to
the [byte-windows Wago runner](wago.go). Both Wago runners were built at
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

### Overlapping stores

One vector load contains enough bytes for the first 14 outputs of a
three-tap stencil. Two shuffles assemble its shifted inputs. The remaining
two bytes of the vector store are provisional and the next store replaces
them. Eight stores advance the original loop by seven vectors. The compiler
requires private memory, checks the complete source and destination spans,
and guards against stores overwriting future input. A final iteration of
the original loop completes the last two bytes. Counts below the cutoff
and in-place filters use the original schedule.

`AS_SIMD_NATIVE_WINDOWS=overlap` uses two rotations of the loaded vector.
`AS_SIMD_NATIVE_WINDOWS=zero` fills the last lanes with zeros instead.
Handwritten strategies `3` and `4` implement the same layouts. The build
compares results, live cursors and writes before a trap. The checks include
outputs one or two bytes before the source, where the overlap guard matters.

On M4 Max, the two-rotation schedule reached 47,916 MiB/s on V8 and
49,667 MiB/s on JavaScriptCore for the 64 KiB horizontal maximum. The
existing four-vector reuse schedule reached 55,677 and 57,836 MiB/s in
separate paired runs. On Wago, four-vector reuse reached 28,993 MiB/s
and the two-rotation schedule reached 23,336 MiB/s. Four-vector reuse
also led at 1 MiB on all three engines. The rates combine both orders.
The V8 and JavaScriptCore samples record background VM and desktop activity.
[M4 V8 samples](../results/arm64-window-overlap-overlap-node-forward-65536.jsonl),
[M4 JavaScriptCore samples](../results/arm64-window-overlap-overlap-bun-forward-65536.jsonl),
[M4 Wago samples](../results/arm64-window-native-overlap-wago-forward-65536.jsonl).

On Ryzen at 64 KiB, the existing profile choices still lead for horizontal
maximum. The two-rotation variant was faster than the equivalent
handwritten version on all three engines. JavaScriptCore favored the
zero-filled variant among the overlapping-store schedules, and still
performed best with untransformed loads. Rates are MiB/s of input.

| Runtime | Plain SIMD | Four-vector reuse | Overlap with rotations | Overlap with zeros |
| --- | ---: | ---: | ---: | ---: |
| V8 | 32,439 | 42,384 | 34,452 | 32,659 |
| JavaScriptCore | 29,726 | 28,444 | 23,539 | 28,716 |
| Wago | 16,418 | 26,012 | 22,643 | 22,350 |

[Ryzen V8 samples](../results/hub-window-overlap-overlap-node-forward-65536.jsonl),
[Ryzen JavaScriptCore samples](../results/hub-window-overlap-zero-bun-forward-65536.jsonl),
[Ryzen Wago samples](../results/hub-window-native-overlap-wago-forward-65536.jsonl).

```sh
sh corpora/byte-windows/build-native.sh
dir=build/window-native
python3 ~/benchmark-lock.py --wait --owner 'as-simd: overlapping byte stencils' -- \
  sh corpora/byte-windows/measure-native-overlap.sh "$dir" build/twitter.min.json hub "$dir/overlap-results" "$WAGO_RUNNER"
node corpora/byte-windows/report-native.mjs "$dir" build/twitter.min.json "$dir/overlap-results"
```

Use `arm64` and a local Wago runner to reproduce the M4 run.

## Throughput

MiB/s of input for a 64 KiB prefix of the pinned Twitter fixture. Each number combines median rates from two fresh processes with opposite module orders. The JS variants use a separately paired SWAR control for each comparison. The SWAR build uses the packed arithmetic profile with the byte-extrema rule disabled. Hub saw concurrent Rust compilation during parts of the run. The M4 ran on battery with an active VM and desktop work.

| Host and engine | Operation | Plain SIMD | SWAR control | Optimized SWAR | Handwritten load reuse |
| --- | --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | Maximum | 31,650 | 2,632 | 3,288 | 2,651 |
| Ryzen JavaScriptCore | Maximum | 28,972 | 2,688 | 3,438 | 2,621 |
| Ryzen Wago | Maximum | 15,783 | 2,639 | 3,271 | 2,619 |
| M4 Max V8 | Maximum | 47,871 | 4,639 | 5,958 | 4,759 |
| M4 Max JavaScriptCore | Maximum | 44,740 | 5,140 | 6,771 | 5,315 |
| Ryzen V8 | Minimum | 31,764 | 2,598 | 3,319 | 2,626 |
| Ryzen JavaScriptCore | Minimum | 26,399 | 2,722 | 3,429 | 2,679 |
| Ryzen Wago | Minimum | 15,684 | 2,634 | 3,303 | 2,644 |
| M4 Max V8 | Minimum | 48,166 | 4,651 | 5,982 | 4,845 |
| M4 Max JavaScriptCore | Minimum | 44,469 | 5,218 | 6,773 | 5,392 |

The packed comparison keeps each byte's borrow inside its seven low bits using the high bit as a guard. It then resolves the comparison from the original high bits and the guarded difference. It improved horizontal maximum by 24% on V8 and 20% on JavaScriptCore in the 24-program Ryzen SWAR cohort. The corresponding geometric means across all 24 programs were 1.007× and 1.009×. The packed profile enables this comparison on x64 and ARM64. Set `AS_SIMD_WORD_BYTE_EXTREMA=0` for the previous lowering.

The guarded six-load and three-load paths are selectable with `AS_SIMD_WORD_WINDOWS=direct` and `AS_SIMD_WORD_WINDOWS=1`, respectively. For XOR parity the three-load path retained only 47–61% of the SWAR control throughput across these engines. The lightweight byte comparison keeps the ordinary loads.

[Ryzen V8](../results/hub-byte-windows-extrema-node-forward.jsonl), [Ryzen JavaScriptCore](../results/hub-byte-windows-extrema-bun-forward.jsonl), [Ryzen Wago](../results/hub-byte-windows-wago-forward.jsonl), [M4 V8](../results/arm64-byte-windows-extrema-node-forward.jsonl), [M4 JavaScriptCore](../results/arm64-byte-windows-extrema-bun-forward.jsonl), [Ryzen cohort V8](../results/hub-window-cohort-extrema-node-forward.jsonl), [Ryzen cohort JavaScriptCore](../results/hub-window-cohort-extrema-bun-forward.jsonl).

### Min/max with whole-word subtraction

For min/max, a borrow entering a lane can change its comparison only
when its two inputs are equal. Either input is valid on a tie. This
lets the SWAR lowering use one full-word subtraction and recover
lane signs from its result and the two input sign bits. The rule
supports signed and unsigned 8-, 16-, and 32-bit lanes. The exhaustive
byte test includes all 65,536 input pairs, with lower lanes arranged
to exercise both incoming borrows. The wider tests include signed
boundary bits and tied lanes.

ARM64 V8 and Wago expand the selection mask with shifts and subtraction.
JavaScriptCore uses multiplication. At 64 KiB on M4 Max, rates were:

| Runtime | Three-byte max, prior → new | Seven-byte max, prior → new | Seven-byte max, handwritten → new |
| --- | ---: | ---: | ---: |
| V8 | 4,577 → 5,480 | 2,346 → 3,028 | 2,274 → 3,019 |
| JavaScriptCore | 5,229 → 5,776 | 2,550 → 2,950 | 2,536 → 2,898 |
| Wago | 4,038 → 4,547 | 2,247 → 2,784 | 2,250 → 2,784 |

Rates are MiB/s of input. The JavaScript comparisons use separate
pairs and combine opposite starting orders. The seven-tap comparison
enables the existing experimental overlapping-load schedule in both
builds. The host was on AC with background VM and desktop activity.
[Raw samples and both widths](borrow-results/arm64).

```sh
npm run build:transform
root=build/word-extrema-borrow
input=build/twitter.min.json
sh corpora/byte-windows/borrow.sh arm64 build
sh corpora/byte-windows/borrow.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/byte-windows/wago.go
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed min-max borrow schedules' -- \
  sh corpora/byte-windows/borrow.sh arm64 measure "$input" "$root/wago-build/wago"
for width in three wide; do
  node corpora/byte-windows/report-native.mjs "$root/$width" "$input" \
    "$root/$width/results" wide-swar-borrow
done
```

Set `AS_SIMD_WORD_EXTREMA_BORROW=0` for guarded lanes, `1` for
multiplication, or `shift` for shift-and-subtract mask expansion.

### Packed extrema inside one half of the lane range

When two samples share their lane's top bit, their difference fits the
signed lane range. One packed subtraction can therefore supply the
ordering bits directly. A borrow from a neighboring lane changes the
ordering only for ties, where either output is equivalent.

`AS_SIMD_WORD_WINDOW_HALF_RANGE=tile` checks the input words for two
vectors at a time. When every lane is in the same half of its range,
the loop uses the cheaper comparison. Mixed tiles use the full
comparison. `sample` additionally checks four spaced groups before
selecting the tiled loop. Sampling only chooses the schedule, and the
per-tile check still controls which comparison runs.

The ordinary AssemblyScript source covers three-, five-, and seven-tap
windows, byte minimum and maximum, and signed halfword maximum. The
suite also includes an XOR window as a control. It compares stock
SIMD, the matched packed rolling loop, and handwritten SWAR. Inputs
cover the lower half, upper half, and full range. The correctness
check also alternates bands within a span and compares overlapping
buffers, exact tails, and writes before traps.

ARM64 V8, JavaScriptCore, and Wago speed builds select `sample` for
contiguous unsigned five-byte minimum, unsigned seven-byte maximum,
and signed seven-halfword maximum loops. Set
`AS_SIMD_WORD_WINDOW_HALF_RANGE=0` to restore the rolling schedule.

#### Channel-wise half ranges

For interleaved windows, different channels can occupy opposite halves of
their lane ranges. For example, an RGBA image can have dark RGB values and
opaque alpha. The experimental channel schedules check that every tap
compares lanes with the same high bit. A periodic sign mask in the first word
and the same mask in subsequent words establish that condition for strides
that divide eight bytes.

`AS_SIMD_WORD_WINDOW_HALF_RANGE=channels` checks each two-vector tile.
`channels16` and `channels64` sample the input and then verify runs of
16 or 64 vectors, including the source words past the last store.
The ordinary packed comparisons handle any run that fails the check.
The same AssemblyScript source covers RGB, RGBA, signed stereo samples,
and two-channel 32-bit data.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/byte-windows/channel-half-range.sh build "$arch"
atock -t bench -d 'as-simd: channel-wise packed extrema' -e 5m -- \
  sh corpora/byte-windows/channel-half-range.sh measure "$arch"
node corpora/byte-windows/channel-half-range-report.mjs "build/channel-half-range/$arch" channels 0
```

The selected defaults first sample the channel pattern and run the tile
checks only when the sample qualifies. Selection is specific to each
runtime and the three- or five-tap window shape. To reproduce the selected
profiles, set `AS_SIMD_CHANNEL_ADAPTIVE=1` for the build, measurement, and
report commands. Use `build/channel-half-range-adaptive/$arch` as the report
directory. `verify-default` compares each exported kernel with the measured
sampled or prior default body. Set `AS_SIMD_WORD_WINDOW_HALF_RANGE=0` to
restore the prior defaults.

At 1 MiB, aligned and one-byte-offset inputs with stable high bits per
channel produced these paired results:

| Host and runtime | Kernel | Input MiB/s | vs. prior SIMD-free default |
| --- | --- | ---: | ---: |
| M4 Max V8 | Five-tap RGBA dilation | 5,337–5,358 | 1.88–1.90× |
| M4 Max JavaScriptCore | Five-tap RGBA dilation | 5,525–5,577 | 1.83× |
| M4 Max Wago | Five-tap RGBA dilation | 5,035–5,037 | 2.07× |
| Ryzen 5950X V8 | Five-tap RGBA dilation | 2,292–3,025 | 1.45–1.70× |
| Ryzen 5950X JavaScriptCore | Five-tap RGBA dilation | 2,464–2,971 | 1.65–2.26× |
| Ryzen 5950X Wago | Signed 16-bit stereo minimum | 1,898–2,760 | 1.16–1.18× |

Each ratio comes from the prior-default pair. The stock SIMD pairs and
the unrestricted-byte inputs are in the capture. The listed kernels
reached 0.13–0.60× stock SIMD on the channel-patterned inputs. The build
checks in-place and overlapping spans and changes confined to the next
band's lookahead.
[Exact modules, samples, and reports](channel-half-range-capture.tar.gz).

The 24-program application suite passed on both architectures. Its nine
profiles per architecture were byte-identical to revision `5494af07`,
and the full transform suite passed.

These M4 Max results cover the three selected kernels. The first
three columns compare the sampled schedule directly with the prior
packed loop, across both sizes, placements, and execution orders.
Rates count input MiB/s at 1 MiB.

| Engine | Low half | High half | Full range | Low-half MiB/s |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.34× | 1.27× | 1.00× | 4,979 |
| JavaScriptCore | 1.40× | 1.36× | 1.01× | 5,218 |
| Wago | 1.33× | 1.27× | 1.00× | 4,632 |

On Ryzen 5950X across all five min/max kernels, sampling reached
1.51–1.56× the matched control for V8, 1.54× for JavaScriptCore, and
1.26–1.32× for Wago on the half-range fixtures. On full-range data
it reached 1.01×, 1.03×, and 0.92× respectively. The AMD64 profiles
remain experimental. Native SIMD led every packed profile.
[M4 Max reports and replay samples](half-range-results/da03aba4/arm64) ·
[Ryzen reports and replay samples](half-range-results/da03aba4/x64).

```sh
arch=arm64
out="build/window-half-range/$arch"
atock -t build -- npm run build:transform
atock -t test -- sh corpora/byte-windows/half-range.sh build "$arch"
atock -t test -- sh corpora/byte-windows/half-range.sh verify-profile arm64
atock -t bench -d 'as-simd: packed half-range extrema' -- \
  sh corpora/byte-windows/half-range.sh measure "$arch"
for fixture in low high full; do
  for phase in 0 1; do
    node corpora/byte-windows/half-range-report.mjs "$out" "$fixture" "$phase"
  done
done
```

Pass `x64` to select the AMD64 profile, and set
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` on the build command
when preparing the Linux Wago runner from another host.
The archived binaries use transform revision `da03aba4`, AssemblyScript
0.28.20, and Wago `227dfd64`. Rebuild the modules and unpack the archive
into the output directory to replay the reports.

#### Larger proofs for packed extrema

The `band16` and `band64` SWAR schedules verify 256-byte and 1 KiB
bands before using the narrower comparison. The proof covers the
carried words beyond the last output in the band. An out-of-range
lane selects the full-range comparison for that band. The original
ordered path handles overlap and calls that can trap.

The 1 MiB sweep covered uniform lower and upper halves, full-range
bytes, and alternating 2 KiB bands interrupted by full-range sections.
Both alignments and module orders ran on M4 Max and Ryzen 5950X with
V8, JavaScriptCore, and Wago. On the alternating input, 256-byte bands
reached 0.88–0.93× the existing per-tile check on M4 Max and 0.83–0.98×
on Ryzen, as geometric means across the five extrema kernels. For
uniform halves on Ryzen, 1 KiB bands reached 1.27–1.57× the unconditional
full-range SWAR loop and 0.90–0.99× the per-tile check. The larger proof
rereads input that the existing per-tile check already has in registers.
Both variants stay opt-in, and the default 24-program modules match the
previous builds byte for byte on both targets.

Use `AS_SIMD_WORD_WINDOW_HALF_RANGE=band16` or `band64` to select the
new strategy when the SWAR optimizer recognizes a rolling window.
The [archive](half-range-results/verified-bands.tar.gz) includes the exact
Wasm, input bytes, samples, and per-kernel rates in MiB/s against plain
SIMD, the full-range packed control, the per-tile check, and handwritten
SWAR. Differential checks exercise a band whose lookahead begins in the
opposite half, aliasing, and partial writes before a trap.

```sh
export AS_SIMD_HALF_RANGE_BANDS=1 AS_SIMD_PAIRED_SIZES=1048576
arch=arm64
atock -t test -- sh -ec 'npm run build:transform; sh corpora/byte-windows/half-range.sh build "$1"' sh "$arch"
atock -t bench -d 'as-simd: verified packed window bands' -- \
  sh corpora/byte-windows/half-range.sh measure "$arch"
capture=$(mktemp -d)
tar -xzf corpora/byte-windows/half-range-results/verified-bands.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/byte-windows/half-range-report.mjs "$capture/$arch" bands 0
```

### Thresholded binary morphology with packed flags

The [AssemblyScript fixture](binary-morphology.ts) thresholds unsigned
pixels and dilates or erodes the resulting binary mask over three
adjacent pixels. With Wasm SIMD disabled, the transform computes one
flag per byte, carries adjacent words across iterations, and combines
shifted flags before expanding the output to `0x00` or `0xff`. This
replaces three overlapping comparisons and mask expansions with one
comparison per pixel and one expansion per output. The fast loop checks
the full spans once. The ordered fallback handles the last vector,
forward overlap, shared memory, and spans that may trap.

The ARM64 V8 and JavaScriptCore speed profiles group four vectors.
Wago groups two. Set `AS_SIMD_WORD_BINARY_MORPHOLOGY=0` to disable it
or select `1`, `2`, or `4` vectors. The build compares each selected
default with its measured binary. V8 and JavaScriptCore passed the
overlap and memory-boundary checks. Wago matched a per-pixel oracle on
the generated 8-bit image.

At 1 MiB on M4 Max, rates are MiB/s of input, with speedup over the
previous SIMD-free lowering in parentheses.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Binary dilation | 13,972 (2.40×) | 14,359 (2.35×) | 11,873 (2.44×) |
| Binary erosion | 14,158 (2.43×) | 14,238 (2.32×) | 11,756 (2.42×) |

The SIMD-free path reached 0.47–0.49× plain SIMD in V8 and
JavaScriptCore and 0.91–0.92× in Wago. The ARM64 capture ran on AC
power with background virtualization and indexing.
[Raw samples, module hashes, and rates](binary-morphology-results/arm64).

```sh
npm run build:transform
out=build/binary-morphology
sh corpora/byte-windows/binary-morphology.sh arm64 build
sh corpora/byte-windows/binary-morphology.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/byte-windows/wago.go
sh corpora/byte-windows/binary-morphology.sh arm64 check "$out/wago-build/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: binary morphology' -- \
  sh corpora/byte-windows/binary-morphology.sh arm64 measure "$out/wago-build/wago"
node corpora/byte-windows/report-native.mjs "$out" "$out/input.bin" "$out/results" binary-morphology
```

#### Reusing thresholded native vectors

With Wasm SIMD enabled, the transform thresholds each input vector once
and reuses its mask in the neighboring windows. The rule recognizes both
thresholds followed by mask dilation or erosion and unsigned grayscale
extrema followed by a threshold. It checks the complete spans and
leaves the final vector and destructive overlap to the original loop.

The ARM64 V8 and JavaScriptCore speed profiles load one vector ahead
around each output store. Wago loads a four-vector group before storing
its outputs. At 1 MiB on M4 Max, the selected builds reached these rates
in MiB/s of input. Parentheses compare with the plain SIMD build.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Binary dilation | 48,534 (1.62×) | 48,000 (1.56×) | 32,333 (2.46×) |
| Binary erosion | 48,411 (1.61×) | 48,048 (1.57×) | 32,807 (2.47×) |

At 1 MiB these schedules also reached 1.15–1.16× handwritten SIMD on
V8, 1.12–1.13× on JavaScriptCore, and 2.52–2.53× on Wago. At 512
bytes the plain SIMD speedups were 1.21–1.25×, 1.38–1.40×, and
1.05–1.07× respectively. A mixed schedule that shifts packed masks in
GP registers and then expands them back into SIMD byte lanes reached
0.61–1.05× plain SIMD at 1 MiB. The capture ran on AC power with
background virtualization and indexing.
[Raw samples, module hashes, and rates](binary-morphology-results/native-arm64).

Set `AS_SIMD_NATIVE_BINARY_MORPHOLOGY=0` to disable this schedule.
The experiment supports `roll4`, `stream4`, `stream8`, and `mask4`
for reproducing the four measured schedules.

```sh
npm run build:transform
export AS_SIMD_BINARY_MORPHOLOGY_NATIVE=1 AS_SIMD_BINARY_MORPHOLOGY_SIZES="512 65536 1048576"
out=build/native-binary-morphology
runner="$out/wago-build/wago"
sh corpora/byte-windows/binary-morphology.sh arm64 build
sh corpora/byte-windows/binary-morphology.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/byte-windows/wago.go
sh corpora/byte-windows/binary-morphology.sh arm64 check "$runner"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: native binary morphology' -- \
  sh corpora/byte-windows/binary-morphology.sh arm64 measure "$runner"
node corpora/byte-windows/report-native.mjs "$out" "$out/input.bin" "$out/results" native-binary-morphology
```

### Streaming packed extrema without Wasm SIMD

The transform recognizes consecutive min or max windows in counted loops
over a source and a destination cursor. It builds wider windows from
overlapping smaller windows and carries partial results across loop
iterations. The loop loads two new 64-bit words per output vector and
checks the complete spans once. It uses the original loop for the tail,
unproven bounds, and overlap where earlier stores can affect later loads.
The live-cursor fixtures cover a shifted 32-bit window and a nine-tap
signed byte maximum at the memory boundary.

M4 Max rates at 1 MiB in MiB/s of input. Parentheses give speedup over
the previous SIMD-free optimizer. JavaScript used separate pairs against
each control. Wago rotated all four profiles together.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Three-tap byte maximum | 6,008 (1.11×) | 6,481 (1.08×) | 5,347 (1.18×) |
| Three-tap byte minimum | 5,994 (1.11×) | 6,142 (1.03×) | 5,618 (1.25×) |
| Five-tap byte minimum | 3,569 (1.22×) | 3,566 (1.14×) | 3,494 (1.44×) |
| Seven-tap byte maximum | 3,681 (1.88×) | 3,694 (1.72×) | 3,394 (2.11×) |
| Seven-tap signed 16-bit maximum | 3,572 (1.88×) | 3,668 (1.74×) | 3,506 (2.18×) |

For those five kernels, the generated schedule reached 1.13–1.79×
handwritten SWAR at 1 MiB. Plain SIMD still led, with the new SWAR
rates at 0.12–0.57× plain SIMD across the three engines. The selected
filters improved at both buffer sizes in each module order. The host
was on AC with background compiler, indexing, and VM activity.
[Raw samples, module hashes, and per-kernel comparisons](stream-swar-results).

The ARM64 V8, JavaScriptCore, and Wago speed profiles enable the rule
for the measured five- and seven-tap layouts. V8 and Wago also select
the three-tap unsigned byte minimum and maximum. Set
`AS_SIMD_WORD_WINDOWS=0` to disable the rule or `stream` to try more
consecutive windows, including signed and wider lanes. The build
checks memory boundaries, overlap, and preceding writes before traps.
Wago also checks output against an independent filter implementation.

```sh
npm run build:transform
root=build/word-window-stream
input=build/twitter.min.json
sh corpora/byte-windows/stream-swar.sh arm64 build
sh corpora/byte-windows/stream-swar.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/byte-windows/wago.go
sh corpora/byte-windows/stream-swar.sh arm64 check "$input" "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: streaming SWAR extrema' -- \
  sh corpora/byte-windows/stream-swar.sh arm64 measure "$input" "$root/wago-build/wago"
for suite in three wide; do
  node corpora/byte-windows/report-native.mjs "$root/$suite" "$input" "$root/$suite/results" wide-swar-stream
done
```

For archive replay, extract the samples and pass each extracted suite
directory to the reporter in place of the corresponding results directory.

### Indexed loops without Wasm SIMD

The same streaming SWAR helper accepts the [indexed window source](wide-indexed.ts).
The ARM64 speed profiles select it for the measured five-tap unsigned
minimum and seven-tap unsigned byte and signed halfword maxima
starting at offset zero. Named temporaries must belong to the matched
pure expression. This capture used the original indexed loop for short
buffers, the last two vectors, unsafe overlap, and possible traps.

At 1 MiB on M4 Max, these are input MiB/s and ratios over the previous
SIMD-free build from the same indexed source.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Five-tap unsigned byte minimum | 3,443 (1.33×) | 3,480 (1.27×) | 3,415 (1.62×) |
| Seven-tap unsigned byte maximum | 3,486 (1.93×) | 3,456 (1.83×) | 3,340 (2.41×) |
| Seven-tap signed halfword maximum | 3,416 (1.94×) | 3,471 (1.83×) | 3,398 (2.40×) |

The automatic schedule reached 1.35–1.80× handwritten SWAR and
0.12–0.35× plain native SIMD at 1 MiB. JavaScript rates use independent
direct pairs with 4 MiB per round. Wago rotates the profiles with
16 MiB per round. The capture ran on AC with background VM and build
activity. [Raw samples, summary and host snapshot](wide-indexed-results/arm64-swar.tar.gz).

Set `AS_SIMD_WORD_INDEXED_WINDOWS=0` to disable this lowering or combine
`AS_SIMD_WORD_INDEXED_WINDOWS=1` with `AS_SIMD_WORD_WINDOWS=stream` to try
other supported shapes. The build verifies that the ARM64 profiles
with the ordered tail disabled emit the measured Wasm byte for byte
and validates with SIMD disabled.
Use the same pinned Wago runner and input as above.

```sh
npm run build:transform
root=build/word-window-indexed/wide
input=build/twitter.min.json
sh corpora/byte-windows/stream-swar.sh arm64 build-indexed
sh corpora/byte-windows/stream-swar.sh arm64 check-indexed "$input" "$WAGO_WINDOW_RUNNER"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: indexed SWAR windows' -- \
  sh corpora/byte-windows/stream-swar.sh arm64 measure-indexed "$input" "$WAGO_WINDOW_RUNNER"
node corpora/byte-windows/report-native.mjs "$root" "$input" "$root/results" wide-swar-indexed
```

#### Ordered packed tails

The ARM64 profiles now compute short and overlapping indexed windows
one output vector at a time in packed words. They reuse intermediate
extrema within each vector and anchor the final load at the end of the
original input span. Both output words are computed before the first
store, which checks the upper half of the destination. Shared-memory
and Wasm64 builds retain the regular lowering.

At 112 bytes on M4 Max, throughput was the following in input MiB/s.
Ratios compare against the same streaming schedule with its previous
tail. Across the nine runtime and filter pairs, 1,008-byte calls
reached 1.00–1.03× and 1 MiB calls reached 0.99–1.03× that control.
The host ran on AC with background VM and build activity.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Five-tap unsigned byte minimum | 2,332 (1.06×) | 2,457 (1.05×) | 301 (1.04×) |
| Seven-tap unsigned byte maximum | 2,049 (1.35×) | 2,357 (1.40×) | 299 (1.10×) |
| Seven-tap signed halfword maximum | 1,718 (1.25×) | 2,196 (1.28×) | 295 (1.08×) |

Set `AS_SIMD_WORD_INDEXED_WINDOW_TAIL=0` to restore the previous tail.
The build checks that the default Wasm matches the measured ordered
module byte for byte. It also checks overlap, exact spans, and bytes
written before traps against the native SIMD build. Wago checks the
output against its independent scalar oracle.
[Raw samples, summary and host snapshot](wide-indexed-results/arm64-swar-tail.tar.gz).

```sh
npm run build:transform
root=build/word-window-indexed-tail/wide
input=build/twitter.min.json
sh corpora/byte-windows/stream-swar.sh arm64 build-indexed-tail
sh corpora/byte-windows/stream-swar.sh arm64 check-indexed-tail "$input" "$WAGO_WINDOW_RUNNER"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: ordered indexed SWAR windows' -- \
  sh corpora/byte-windows/stream-swar.sh arm64 measure-indexed-tail "$input" "$WAGO_WINDOW_RUNNER"
node corpora/byte-windows/report-native.mjs "$root" "$input" "$root/results" wide-swar-indexed-tail
```

### Disjoint pairs in the three-tap SWAR loop

`AS_SIMD_WORD_WINDOWS=pairs` first computes extrema for disjoint pairs of
adjacent pixels. Each output then uses one of those extrema and its third
pixel. Even output lanes use the current pair and odd output lanes use
the next pair. The fast path carries a word and its pair extrema into
the next iteration. It uses the existing full-span guard and ordered
tail. The build checks unsigned byte filters, signed byte and halfword
filters, and a shifted 32-bit minimum with live cursors.

The `ordered-pairs` schedule covers three contiguous unsigned-byte taps
starting at offset zero. The transform keeps the paired loop for
forward-safe spans. It uses exact-width packed reads for short spans,
tails, and overlap that requires the original iteration order. An
auxiliary cursor can advance with the two buffers. The build checks
live cursors, the postdecrement count, and partial writes before a trap.
The `shift` comparison expands SWAR comparison flags with shifts and
a subtraction.

On Ryzen, the automatic ordered schedule reached the following rates
for the one-mebibyte maximum filter. The prior and handwritten columns
come from separate paired comparisons in V8 and JavaScriptCore. Wago
rotated all schedules together.

| Runtime | MiB/s in the prior-SWAR comparison | vs. prior SWAR | vs. handwritten SWAR | vs. stock SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 2,545 | 1.29× | 1.12× | 0.10× |
| JavaScriptCore | 1,909 | 1.11× | 1.02× | 0.13× |
| Wago | 1,830 | 1.27× | 0.89× | 0.18× |

The shift variant reached 2,780 MiB/s for V8 maximum (1.41× the
previous optimizer) and 2,872 MiB/s for minimum (1.45×). The 24-program
cohort used the ordered schedule. Its maximum filter gained 20–23% in
V8 and 9–10% in JavaScriptCore across aligned and one-byte-offset
buffers, compared with prior SWAR. Those whole-cohort comparisons
were 1.007–1.009× and 1.003–1.004× respectively.

The x64 V8 and JavaScriptCore SIMD-free speed profiles now select the
ordered schedule. Their standalone filter and application modules
match the measured builds byte for byte. Both targets passed the
24-program correctness check and SIMD-free validation. Set
`AS_SIMD_WORD_WINDOWS=0` to disable the schedule.

The paired capture used transform revision `b4e87dce5671e64f672f3084456cd50afb8ee68d`,
Node 26.4.0, Bun 1.4.0, and the pinned Wago runner on CPU 2.
[Window and cohort receipts, rates, and module hashes](stream-swar-results/ordered-pairs-x64/).

```sh
arch=x64
out=build/word-window-ordered
atock -t build -- env PATH="$PATH" GOPATH="$(go env GOPATH)" \
  GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/byte-windows/stream-swar.sh "$1" build-ordered
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner" corpora/byte-windows/wago.go
' sh "$arch" "$out"
atock -t bench -d 'as-simd: packed three-tap byte windows' -e 3m -- \
  env PATH="$PATH" sh corpora/byte-windows/stream-swar.sh "$arch" measure-ordered build/twitter.min.json "$out/runner/wago"
node corpora/byte-windows/report-native.mjs "$out/three" build/twitter.min.json "$out/three/results" wide-swar-ordered
```

At 1 MiB on M4 Max, rates are input MiB/s from each runtime's previous
SIMD-free schedule to the paired loop. JavaScript rates use the matched
comparison for that runtime. Wago rotated all profiles together.

| Runtime | Three-tap maximum | Three-tap minimum |
| --- | ---: | ---: |
| V8 | 5,744 → 5,986 | 6,109 → 6,330 |
| JavaScriptCore | 5,993 → 6,811 | 5,977 → 6,715 |
| Wago | 5,379 → 5,540 | 5,669 → 5,539 |

The schedule remains opt-in. The host ran on AC with background
virtualization and desktop activity. [Verified rates](pairs-swar-results/arm64-summary.jsonl),
[samples and host snapshots](pairs-swar-results/arm64.tar.gz),
[build and input hashes](pairs-swar-results/manifest.txt).

The ARM64 V8 and JavaScriptCore SIMD-free speed profiles pair unsigned
three-tap byte windows at 64 KiB and above. Below that size, V8 uses the
rolling loop and JavaScriptCore uses the ordinary lowering. Set
`AS_SIMD_WORD_WINDOWS=previous` to reproduce the prior profiles. The
build checks both sides of the cutoff, same-buffer and shifted overlap,
and writes before a memory trap. The default modules match the timed
`AS_SIMD_WORD_WINDOWS=large-pairs` builds byte for byte.

At 1 MiB on M4 Max, the cutoff build reached 6,410 MiB/s for maximum
and 6,235 MiB/s for minimum on V8, up 3.6% and 2.3% from the previous
schedule. JavaScriptCore reached 6,820 and 6,596 MiB/s, up 19.1% and
13.5%. At 64 KiB, V8 gained 6.9% and 3.0% and JavaScriptCore gained
16.7% and 12.4%. The host ran on AC with
background virtualization and Docker activity.
[Verified rates](pairs-swar-results/arm64-cutoff-summary.jsonl),
[raw samples and host snapshots](pairs-swar-results/arm64-cutoff.tar.gz),
[build and input hashes](pairs-swar-results/arm64-cutoff-manifest.txt).

```sh
sh corpora/byte-windows/stream-swar.sh arm64 build-cutoff
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired SWAR cutoff' -- \
  sh corpora/byte-windows/stream-swar.sh arm64 measure-cutoff build/twitter.min.json
root=build/word-window-cutoff
node corpora/byte-windows/report-native.mjs "$root" build/twitter.min.json "$root/results" wide-swar-cutoff
```

```sh
arch=arm64
root=build/word-window-pairs
input=build/twitter.min.json
sh corpora/byte-windows/stream-swar.sh "$arch" build-pairs
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/byte-windows/wago.go
sh corpora/byte-windows/stream-swar.sh "$arch" check-pairs "$input" "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired SWAR extrema' -- \
  sh corpora/byte-windows/stream-swar.sh "$arch" measure-pairs "$input" "$root/wago-build/wago"
node corpora/byte-windows/report-native.mjs "$root/three" "$input" "$root/three/results" wide-swar-pairs
```

### Portable paired byte extrema

The SIMD-free default recognizes three adjacent unsigned byte minima or
maxima in pointer loops. It carries the extrema of disjoint adjacent
pairs and loads the remaining candidates with unaligned 64-bit reads.
This replaces the shifts and ORs used to assemble those candidates in
the earlier paired schedule. The fast path requires private memory,
in-bounds spans, and forward-safe overlap. The ordered tail reads only
the original span and preserves writes before a trap.

Both hosts ran identical Wasm built without an engine or target hint.
The capture used AssemblyScript 0.28.21 and covers the maximum and
minimum filters at 1 MiB. Rates are
input MiB/s in the prior-SWAR comparison. The handwritten baseline
uses packed GP words and the stock baseline uses AssemblyScript SIMD.

| Host | Runtime | Maximum / minimum MiB/s | vs. prior SWAR | vs. handwritten SWAR | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 6,760 / 6,335 | 1.46× / 1.37× | 1.34× / 1.29× | 0.14× / 0.14× |
| M4 Max | JavaScriptCore | 7,138 / 6,780 | 1.38× / 1.31× | 1.28× / 1.22× | 0.16× / 0.15× |
| M4 Max | Wago | 5,910 / 5,760 | 1.49× / 1.47× | 1.28× / 1.25× | 0.47× / 0.45× |
| Ryzen 5950X | V8 | 2,879 / 2,360 | 1.57× / 1.33× | 1.36× / 1.26× | 0.10× / 0.09× |
| Ryzen 5950X | JavaScriptCore | 3,453 / 3,069 | 1.47× / 1.28× | 1.43× / 1.26× | 0.19× / 0.14× |
| Ryzen 5950X | Wago | 2,206 / 2,432 | 1.21× / 1.35× | 1.01× / 1.10× | 0.18× / 0.20× |

Across 1 KiB, 64 KiB, and 1 MiB, the new schedule reached
1.12–1.60× prior portable SWAR. The shift-based variant reached
1.42× prior SWAR for the 1 MiB maximum on Ryzen Wago, where the
load-based variant reached 1.21×. The load-based variant improved
both filters at every tested size and on every host and runtime pair.

The build checked exact output, live cursors, shifted and exact aliases,
unaligned spans, and writes before traps. Wago also checked against its
independent scalar oracle. The portable 24-program cohort changed only
`morphologyHorizontalMax` in the SIMD-free module. The shared-memory
build matched the previous schedule byte for byte. Set
`AS_SIMD_WORD_WINDOWS=0` to restore the prior lowering.
[Wasm and paired samples](stream-swar-results/portable-swar-windows.tar.gz).

```sh
arch=arm64
root=build/word-window-portable
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/window-twitter.json
atock -t build -- npm run build:transform
atock -t test -- sh corpora/byte-windows/stream-swar.sh "$arch" build-portable
atock -t test -- sh corpora/byte-windows/stream-swar.sh "$arch" verify-portable
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/byte-windows/wago.go
AS_SIMD_BUFFER_PHASE=0 atock -t bench -d 'as-simd: portable byte extrema' -- \
  sh corpora/byte-windows/stream-swar.sh "$arch" measure-portable build/window-twitter.json "$root/runner/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/byte-windows/report-native.mjs "$root/three" \
  build/window-twitter.json "$root/three/results" wide-swar-portable
```

Replay the archived comparison by extracting it into a directory and
passing that directory and its `results` subdirectory to the report
command with the pinned Twitter fixture.

#### Indexed buffer loops

The portable schedule also recognizes indexed loads and stores, with
offsets computed directly or kept in local constants. It accepts signed
and unsigned block indices as well as byte offsets that advance by a
vector, including nonzero range starts. If a byte loop's bound permits
its counter to wrap, the transform keeps the original loop. The range
checks exercise wraparound, aliases, and partial writes before a trap.

At 1 MiB, the indexed default reached the following throughput.
The two figures in each column are for unsigned maximum and minimum.
Both hosts ran the same Wasm with 64-byte-aligned buffers. The captures
also cover 1 KiB and 64 KiB and alternate module order.

| Host | Runtime | Input MiB/s | vs. prior indexed SWAR | vs. handwritten SWAR | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 6,479 / 6,348 | 1.49× / 1.45× | 1.35× / 1.30× | 0.15× / 0.15× |
| M4 Max | JavaScriptCore | 7,270 / 6,860 | 1.47× / 1.39× | 1.28× / 1.23× | 0.15× / 0.14× |
| M4 Max | Wago | 5,717 / 5,805 | 1.58× / 1.59× | 1.28× / 1.27× | 0.32× / 0.27× |
| Ryzen 5950X | V8 | 3,193 / 2,768 | 1.75× / 1.52× | 1.39× / 1.27× | 0.13× / 0.11× |
| Ryzen 5950X | JavaScriptCore | 2,716 / 2,587 | 1.31× / 1.24× | 1.16× / 1.12× | 0.11× / 0.10× |
| Ryzen 5950X | Wago | 1,676 / 1,727 | 1.11× / 1.18× | 0.81× / 0.82× | 0.14× / 0.14× |

On Ryzen Wago, the shift-based schedule reached 1.20× prior SWAR on
the 1 MiB maximum, compared with 1.11× for direct loads. Direct loads
improved both filters at every measured size on all six host and
runtime pairs. Wago checked each implementation against its scalar
oracle. The existing portable 24-program builds and the shared-memory
range fixture were byte-identical before and after.
[Indexed Wasm and paired samples](stream-swar-results/indexed-portable-swar-windows.tar.gz).

Use the portable commands above with
`AS_SIMD_INDEXED_PORTABLE_CAPTURE=1` exported and
`root=build/word-window-indexed-portable`. The verification command
also checks the range fixtures in V8 and JavaScriptCore. Set
`AS_SIMD_WORD_INDEXED_WINDOWS=0` to restore the prior indexed lowering.

#### Pointer loops with named intermediates

The portable three-tap byte schedule now recognizes straight-line vector
locals and advancing cursors initialized from the input and output
pointers. The matcher requires each vector initializer to feed the
stored result exactly once. It keeps a loop with an unused load intact
because that load can trap even when all three filter taps are readable.
The tests also compare live cursor values and the postdecrement count.

The [named fixture](cursor-locals.ts) uses ordinary SIMD builtins. The
default fallback emits the same Wasm as for the equivalent inline tree.
The previous boxed path called the allocator three times per vector
for these min and max loops. The new bodies make no calls. At 1 MiB,
the benches pair stock SIMD and the prior SIMD-free lowering with the
new default, at aligned and one-byte-offset placements.

| Host | Runtime | Default MiB/s | vs. prior SWAR | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 5,849–6,608 | 54–57× | 0.14–0.15× |
| M4 Max | JavaScriptCore | 6,331–6,799 | 48–50× | 0.15–0.17× |
| M4 Max | Wago | 5,189–5,727 | 60–63× | 0.44–0.46× |
| Ryzen 5950X | V8 | 2,380–2,859 | 57–69× | 0.09–0.12× |
| Ryzen 5950X | JavaScriptCore | 2,578–2,754 | 55–59× | 0.11–0.13× |
| Ryzen 5950X | Wago | 1,669–1,715 | 55–57× | 0.16–0.22× |

Ranges cover both filters and placements. Rates come from the stock
SIMD pairs. Both hosts ran identical modules built with AssemblyScript
0.28.21, with Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`.
The Ryzen process was pinned to logical CPU 2. The shared-memory
fixture matched its opt-out build byte for byte. All four modules in
the earlier 24-program paired capture rebuilt byte for byte.

The [handwritten sweep](split-three-tap.ts) compares two alternatives
against the existing allocation-free SWAR schedule. Each replaces the
three full-width byte neighborhoods with two loads. Two adjacent
outputs share the extremum of their two middle pixels. One variant uses
the high bit of each widened lane to select the extremum. The other
guards each subtraction and uses its masked difference to form the
result. Both read the original spans and use an ordered path for
overlap that affects later reads or may trap.

The high-bit selection variant reached 1.06–1.28× the portable SWAR
default on Ryzen Wago at 1 MiB. On M4 Max Wago it reached 0.78–0.79×.
The guarded subtraction variant reached up to 1.36× on Ryzen, with
slowdowns to 0.85× on M4 Max and 0.90× on Ryzen across the captured
sizes and placements. The portable default keeps the earlier
paired schedule. [Modules, input, and paired samples for both hosts](stream-swar-results/cursor-locals-capture.tar.gz).

```sh
root=build/word-window-cursor-capture
mkdir -p build
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json > build/window-twitter.json
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/byte-windows/cursor-locals.sh build build/window-twitter.json
'
atock -t bench -d 'as-simd: named windows and split-lane schedules' -e 2m -- \
  sh corpora/byte-windows/cursor-locals.sh measure "$root/runner/wago" mac
node corpora/byte-windows/report-cursor-locals.mjs "$root" mac
```

For Ryzen, stage the modules, input, measurement scripts, and
`runner-amd64/wago` with the same relative paths. Run the measure
command through `atock --on remote -t bench` with the AMD64 runner
and `ryzen` as the host label. The reporter verifies Wasm and input hashes
and recomputes paired medians from both module orders.

## Reproduce

Build from the repository root with the pinned compiler and payload described in the [corpus instructions](../README.md#build-the-24-standalone-programs). Substitute `arm64` for `x64` and a suitable receipt prefix for `hub` on the M4.

```sh
npm run build:transform
sh corpora/byte-windows/build.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: byte windows' -- \
  sh corpora/byte-windows/measure.sh x64 hub build/twitter.min.json
```

The build checks each module against plain SIMD. The Wago driver also compares every distinct kernel output against an independent byte-by-byte reference. In a temporary Go module, copy `wago.go`, require `github.com/wago-org/wago@v0.0.0`, replace it with the local Wago checkout, and run `go build -mod=mod -o byte-windows-wago .`. The recorded Wago revision was `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Pass the built Wasm directory, payload, order and revision to the runner. Use `check` for correctness only and time `forward` and `reverse` under the host lock.

### Reusing adjacent extrema

A three-lane minimum or maximum is the minimum or maximum of its two
adjacent pairs. The paired schedules retain the last pair vector and build
each new one from two overlapping loads. Each output then needs one byte
shuffle and one min or max. The rule accepts signed and unsigned 8-, 16-
and 32-bit lanes. The XOR filter keeps its ordinary loop in these profiles.

Set `AS_SIMD_NATIVE_WINDOWS=pairs4` or `pairs8` to group four or eight
vectors. `pairs-overlap` uses a one-input shuffle and writes one provisional
lane per store. It permits the fast path when the output is disjoint or
precedes the input by at least one lane. The following store replaces the
provisional lane. The original tail and overlap fallback preserve write
order and traps.

The build compares live cursors and complete memory contents around the
group boundary and on read and write traps. The timing harness checks the
results and processes 16 MiB per round in both module orders. Use the
[pinned Wago runner](#reproduce-native-schedules) for Wago measurements.

The `roll-stream4-index`, `pairs-stream4-index`, and
`rows-roll-stream4-index` profiles interleave each next load with the
preceding store. A single byte index advances the SIMD group and
updates the original cursors before the tail. The `roll4-index` and
`pairs4-index` controls keep the previous ordering for comparison.
Handwritten strategy 8 uses the indexed, streamed pair loop.

```sh
npm run build:transform
arch=arm64
out=build/window-streamed
sh corpora/byte-windows/build-streamed.sh "$arch"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/byte-windows/wago.go
python3 ~/benchmark-lock.py --wait --owner 'as-simd: streamed byte windows' -- \
  sh corpora/byte-windows/measure-streamed.sh "$arch" build/twitter.min.json "$out/receipts" "$out/wago-build/wago"
node corpora/byte-windows/report-streamed.mjs "$arch" build/twitter.min.json "$out/receipts"
```

Wago ARM64 now selects the streamed, indexed rolling loop for three-tap
byte windows at the existing 1 KiB cutoff. The screen found a 7–12%
gain across maximum, minimum, and XOR at 64 KiB and 1 MiB. At the
cutoff, all three stayed within 3.2% of the previous schedule. At
4 KiB, all three gained 2.0–2.4%. The three-row screen stayed within
1.6% on Wago at the two larger sizes.

In the full 24-program cohort, only `morphologyHorizontalMax` changed.
Its throughput in input MiB/s was:

| Buffer phase | Input | Previous optimizer | Indexed rolling | Gain |
| --- | --- | ---: | ---: | ---: |
| 0 | 64 KiB | 28,212 | 30,987 | 9.8% |
| 0 | 1 MiB | 34,749 | 37,957 | 9.2% |
| 1 | 64 KiB | 29,149 | 31,643 | 8.6% |
| 1 | 1 MiB | 32,094 | 34,975 | 9.0% |

Both the wider single-row and the multi-row modules rebuilt byte for
byte. The timed M4 Max was on AC with an active background VM.
[Screen, full-cohort summaries, and raw samples](streamed-results/arm64).

To replay the full-cohort confirmation, use AssemblyScript 0.28.20
and the [pinned Wago stream runner](../stream-order#reproduce).
Build `corpora/applications/index.ts` with `--config none --enable
simd -O3 --exportRuntime --transform ./transform` and
`AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago`. Save the default as
`wago.wasm`. Build `plain.wasm` with the same settings plus
`AS_SIMD_NATIVE_WINDOWS=roll4 AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64`
to restore the previous optimizer. Build `hand.wasm` from
`corpora/handwritten/index.ts` with the same compiler flags and
omit the transform. Extract the receipt archive, copy
`qualification/receipts/manifest.json` beside the Wasm files, then run
`corpora/cohort/report.mjs` against each phase's receipt directory.
Set `AS_SIMD_COHORT_DIR` to the module directory,
`AS_SIMD_COHORT_ROUND_BYTES=4194304`, and
`AS_SIMD_BUFFER_PHASE` to the phase. In these confirmation receipts,
the reporter's `plain` field represents the previous optimizer.

On ARM64 JavaScriptCore the optimizer now selects four-vector pair reuse
for 4–128 KiB of unsigned byte extrema. It uses the preceding rolling
schedule outside that range. At 64 KiB on M4 Max, the maximum rose from
58,892 to 73,306 MiB/s and the minimum from 58,725 to 73,528 MiB/s. Both
gained 25% over the previous transform and 14–15% over the handwritten
four-vector pair loop. At 1 KiB the new profile lost 4–5%. At 256 KiB
through 1 MiB it stayed within 1%. Use `AS_SIMD_NATIVE_WINDOWS=adaptive`
to select the size rule explicitly.

At 64 KiB on Ryzen, JavaScriptCore's four-vector pair schedule gained 7%
on maximum and lost 6% on minimum. V8 and Wago favored the previous
schedule. The [raw samples](pairs-results) include both operations, each
handwritten variant, and the parity control on both hosts.

### Rolling three-tap extrema for wider lanes

`AS_SIMD_NATIVE_WINDOWS=roll-lanes-stream4-index` extends the indexed
rolling loop to signed and unsigned byte, halfword, and word extrema.
It carries the last loaded vector into the next group and loads one
new vector per output. Two shuffles select the shifted taps. The
full-span guard includes the lane-width-dependent source halo and keeps
the ordered loop for forward overlap and potential traps.
Window loads can start at a constant offset from the cursor, as in a
cropped image row. Bounds and overlap checks include that displacement.

The ARM64 V8 and Wago speed profiles select this loop for halfword
and word extrema starting at 64 KiB. Set `AS_SIMD_NATIVE_LANE_WINDOWS=0`
to compare with the preceding defaults. Byte extrema and the JavaScriptCore
profile use their separately qualified schedules.

The experiment uses three existing fixtures with live cursors. They
compute an unsigned byte maximum, a signed PCM16 minimum, and an
unsigned 32-bit depth maximum. The build checks exact memory effects and
return values before timing. The Wago driver also checks each kernel
against an independent scalar implementation. Captures compare the
candidate with plain SIMD, the current runtime profile, and four-vector
pair reuse at 64 KiB and 1 MiB in both module orders.

| Runtime | Size | PCM16 prior → rolling (MiB/s) | Depth prior → rolling (MiB/s) | Rolling vs plain SIMD, PCM16 / depth |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 42,857 → 54,801 | 43,423 → 54,874 | 1.26× / 1.26× |
| V8 | 1 MiB | 42,078 → 47,868 | 42,338 → 47,402 | 1.11× / 1.14× |
| JavaScriptCore | 64 KiB | 52,951 → 57,075 | 53,366 → 57,143 | 1.38× / 1.39× |
| JavaScriptCore | 1 MiB | 48,089 → 56,402 | 49,363 → 55,479 | 1.30× / 1.31× |
| Wago | 64 KiB | 18,668 → 31,134 | 18,953 → 31,950 | 2.62× / 2.60× |
| Wago | 1 MiB | 20,732 → 35,956 | 20,867 → 36,129 | 2.87× / 2.89× |

Compared with four-vector pair reuse, rolling reached 1.07–1.18× on V8
and 1.58–1.69× on Wago across the two wider kernels. On JavaScriptCore
it reached 0.83–0.85× at 64 KiB, and 1.00–1.05× at 1 MiB.
[Recorded Wasm, timings, and summaries](streamed-results/arm64-three-tap-lanes.tar.gz).

```sh
atock -t build -d 'as-simd: rolling lane windows' -- sh -eu -c '
  npm run build:transform
  sh corpora/byte-windows/three-tap-lanes.sh build arm64
'
atock -t bench -d 'as-simd: rolling lane windows' -e 4m -- env AS_SIMD_BUN="$(command -v bun)" \
  sh corpora/byte-windows/three-tap-lanes.sh measure arm64 build/twitter.min.json
node corpora/byte-windows/report-three-tap-lanes.mjs arm64 build/twitter.min.json
```

To replay, extract the archive and pass the extracted directory as the
reporter's third argument.

#### JavaScriptCore pair reuse in a bounded range

The ARM64 JavaScriptCore speed profile selects four-vector pair reuse for
halfword and word extrema from 64 through 128 KiB. The
emitted loop retains one vector of adjacent extrema and uses one shuffle
per output. The range guard passes shorter and longer buffers to the
existing schedule. The correctness check exercises calls immediately
below, at, and above both cutoffs.

| Input | Buffer phase | PCM16 prior → paired (MiB/s) | Depth prior → paired (MiB/s) | Paired vs plain SIMD, PCM16 / depth |
| --- | ---: | ---: | ---: | ---: |
| 64 KiB | 0 | 55,669 → 73,005 | 55,879 → 72,348 | 1.68× / 1.70× |
| 64 KiB | 1 | 51,301 → 65,090 | 51,018 → 64,976 | 1.59× / 1.58× |
| 128 KiB | 0 | 44,944 → 60,113 | 47,028 → 59,901 | 1.47× / 1.51× |
| 128 KiB | 1 | 43,983 → 53,866 | 44,715 → 55,192 | 1.44× / 1.44× |

Phase 0 aligns both buffers to 64 bytes. Phase 1 offsets both by one
byte. At 256 KiB and 1 MiB, PCM16 and depth stayed within 2% of the
previous profile. At 32 KiB, PCM16 lost 4.6–6.1%. The byte filter's
Wasm function body matched the control.
[Wasm, timing receipts, and replay summaries](streamed-results/arm64-jsc-three-tap-pairs.tar.gz).

```sh
export AS_SIMD_LANE_WINDOWS_DIR=build/three-tap-lanes-jsc/arm64
atock -t build -d 'as-simd: ranged JavaScriptCore pair reuse' -- sh -eu -c '
  npm run build:transform
  sh corpora/byte-windows/three-tap-lanes.sh build-jsc-pairs arm64
'
atock -t bench -d 'as-simd: ranged JavaScriptCore pair reuse' -e 3m -- env AS_SIMD_BUN="$(command -v bun)" \
  AS_SIMD_BUFFER_PHASE=0 sh corpora/byte-windows/three-tap-lanes.sh measure-jsc-pairs arm64 build/twitter.min.json
node corpora/byte-windows/report-three-tap-lanes.mjs arm64 build/twitter.min.json "$AS_SIMD_LANE_WINDOWS_DIR" --jsc-pairs
```

In the complete 24-program M4 JavaScriptCore module, horizontal maximum
reached 71,770 MiB/s from 45,105 MiB/s with plain SIMD at 64 KiB. In the
direct comparison with the previous transform it reached 68,391 from
54,557 MiB/s. The geometric mean across all 24 was 1.98× plain SIMD at
64 KiB and 1.56× at 1 MiB, with 19 and 10 programs reaching 1.5× at the
respective sizes. Against the previous transform the cohort moved by
1.0% and 1.3%. The M4 was on AC power.

```sh
npm run build:transform
arch=x64
input=build/twitter.min.json
out=build/window-pairs/receipts
sh corpora/byte-windows/build-pairs.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: paired extrema' -- \
  sh corpora/byte-windows/measure-pairs.sh "$arch" "$input" "$out" "${WAGO_WINDOW_RUNNER:-}"
node corpora/byte-windows/report-native.mjs build/window-pairs "$input" "$out"
```

For the M4 size sweep and complete 24-program comparison, use `arch=arm64`
and pass `adaptive` or `cohort` as the fifth argument to the same measurement
script. The build checks the selected ARM64 JavaScriptCore default against
the measured Wasm byte for byte.

## Interleaved RGB, RGBA, and stereo windows

[The corpus](strided.ts) computes horizontal extrema within each channel.
Its tap distances are three bytes for RGB8, four for RGBA8 and stereo
PCM16, and eight for stereo PCM32. The RGBA8 fixtures include both a
three-tap minimum and a five-tap maximum. Each loop returns its updated
cursors, so checks cover both output bytes and loop state.

The transform infers tap stride separately from lane width. It checks the
complete source halo and output span before moving reads across stores.
A source overlap that can affect a later read uses the ordered loop.
The native schedules compare a carried pair, a streamed pair, a streamed
input vector, and a tree seeded by adjacent extrema. The SIMD-free
schedule carries partial extrema in GP words with lane-width-specific
comparisons and tap-stride-specific shifts. [The handwritten control](strided-hand.ts)
uses four ordered stores per loop iteration.

Build the native and SIMD-free variants and the pinned Linux Wago runner
from the repository root. Use the [pinned input](../README.md#build-the-24-standalone-programs)
as `build/twitter.min.json`. Stage the resulting `build/strided-windows/x64`
directory, input file, and measurement scripts on the AMD64 host.

```sh
atock -t build -d 'as-simd: interleaved windows' -- sh -eu -c '
  npm run build:transform
  GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/byte-windows/strided.sh build x64
'
# Run on the AMD64 host with Node and Bun on PATH.
atock -t bench -d 'as-simd: interleaved windows' -e 4m -- \
  sh corpora/byte-windows/strided.sh measure x64 build/twitter.min.json
node corpora/byte-windows/report-three-tap-lanes.mjs x64 build/twitter.min.json \
  build/strided-windows/x64 --strided
```

### Ryzen 9 5950X results

Rates are input MiB/s at 1 MiB with the speedup against stock SIMD in
parentheses. The pinned payload is repeated as bytes and interpreted
according to each kernel's channel layout. Measurements used both module
orders on guest CPU 2. The JavaScript runners used 64-byte-aligned buffers.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| RGB8 three-tap maximum | 34,288 (1.25×) | 25,317 (0.99×) | 19,286 (1.61×) |
| RGBA8 three-tap minimum | 34,681 (1.21×) | 32,927 (1.37×) | 19,464 (1.55×) |
| Stereo PCM16 three-tap minimum | 33,935 (1.20×) | 33,470 (1.37×) | 20,320 (1.66×) |
| Stereo PCM32 three-tap maximum | 32,833 (1.10×) | 30,610 (1.49×) | 20,491 (1.61×) |
| RGBA8 five-tap maximum | 33,757 (1.62×) | 23,142 (1.18×) | 14,932 (1.65×) |

At 64 KiB all five chosen V8 schedules reached 1.54–1.67× stock SIMD.
Wago reached 1.55–1.66× stock SIMD and 1.18–1.33× the handwritten loop
across the five kernels at 1 MiB. The packed-word schedules improved
over the previous fallback by 1.11–1.43× on V8 and 1.26–1.52× on Wago at
1 MiB. On JavaScriptCore the byte and 32-bit kernels gained 1.08–1.80×
while PCM16 ran at 0.87× the previous fallback.

The AMD64 speed profiles select the rolling vector schedule for three
taps and the adjacent-pair tree for five taps. JavaScriptCore selects
paired loads at four-byte tap strides for the three-tap kernels.
Its SIMD-free profile keeps the previous schedule for 16-bit lanes.
Set `AS_SIMD_NATIVE_STRIDED_WINDOWS=0` or `AS_SIMD_WORD_STRIDED_WINDOWS=0`
to disable the respective defaults. The `verify-default` build action
checks the selected exported functions against the timed Wasm.

[Per-kernel rates for every schedule](streamed-results/x64-strided-summary.jsonl) ·
[Raw samples and module hashes](streamed-results/x64-strided.tar.gz).
To replay, rebuild the modules, extract the archive into the build
directory, and run the reporter above.
