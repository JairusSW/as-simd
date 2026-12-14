# SIMD output fusion

## Dependent output passes

An output can feed the next pass while remaining visible in memory. The
forwarding pass recognizes adjacent pointwise loops with the same trip
count and distinct output addresses. It checks complete, disjoint spans
before fusion, keeps both stores, and lets the second calculation reuse the
first vector and any shared inputs. Overlapping or trapping spans use the
original loops.

Set `AS_SIMD_MAP_FORWARD=1` to interleave the stores. With
`AS_SIMD_MAP_FORWARD=grouped`, the loop computes four vectors before
retiring one output stream at a time. The build verifies that the grouped
loop writes both outputs without reloading the intermediate.

ARM64 Wago now selects grouped forwarding for two dependent passes.
The ARM64 V8 profile selects it when the second pass also reads an
original input from the first pass. Set `AS_SIMD_MAP_FORWARD=0` to
keep the separate passes.

On M4 Wago at 1 MiB, grouped stores raised the exposure, PCM residual,
and conjugation pipelines from **13,350 → 22,637**, **13,402 → 21,796**,
and **14,740 → 24,437 MiB/s** versus plain SIMD. The interleaved schedule
ran below plain SIMD on all three. [Grouped samples](forward-results/arm64-grouped),
[interleaved samples](forward-results/arm64-interleaved).

Against the prior optimizer at 1 MiB, Wago gained 56% for exposure, 58%
for PCM residual, and 22% for conjugation. The automatic schedule
reached 0.95–1.08× the grouped handwritten code in the same run.
[Prior optimizer and grouped handwritten controls](forward-results/arm64-control).
In the selected ARM64 V8 build at 1 MiB, exposure reached **28,681 MiB/s**
from **21,028** and PCM residual reached **24,213 MiB/s** from **17,985**.
Conjugation kept its existing schedule and stayed within 1% of the control
at both sizes. [Selected V8 comparison](forward-results/arm64-selected-v8).
[Three input sizes and grouped handwriting](forward-results/arm64-tuned).

```sh
arch=arm64
export AS_SIMD_FANOUT_MODULES=build/map-forward-grouped
export AS_SIMD_FORWARD_LAYOUT=grouped
out="$AS_SIMD_FANOUT_MODULES/results-$arch"
sh corpora/map-fanout/build-forward.sh "$arch-v8" "$arch-jsc" "$arch-wago"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: forwarded outputs $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --preset 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --preset
```

Set `WAGO_STREAM_RUNNER` to the pinned stream runner for the Wago pass.
Use `AS_SIMD_FORWARD_LAYOUT=1` and a separate build directory for the
interleaved comparison. Set `AS_SIMD_FORWARD_HAND=2` to build the
handwritten four-vector version with grouped stores. To repeat the
prior optimizer comparison, copy `control.wasm` to `plain.wasm` in a
separate module directory before measuring.

### In-place final output

`AS_SIMD_MAP_FORWARD_ALIASES=1` allows an output to reuse an input at the
exact same address when the unfused pipeline finishes reading the old value
before the overwrite. The check applies to both distinct arguments that
alias at runtime and a pointer used for both roles in the source. Partial
overlap and overlap between output spans still use the original loops.

ARM64 Wago and V8 speed profiles use the alias guard when the second
pass also reads an original input from the first. In the direct M4
control at 1 MiB, the Wago exposure and PCM residual pipelines ran
**1.53×** and **1.62×** the previous optimizer in place. The same
comparison in V8 reached **1.48×** and **1.31×**. With separate buffers,
those two Wago pipelines stayed within 2% of the control across all
three sizes. Conjugation lost 13% with separate 1 MiB buffers in
Wago, so the ARM64 Wago profile uses the disjoint check for that shape.
Set `AS_SIMD_MAP_FORWARD_ALIASES=0` to use the disjoint check for all
forwarded outputs. [Direct in-place control](forward-results/arm64-guard-final-input),
[separate-buffer control](forward-results/arm64-guard-separate).

With the final output reusing the first input, Wago reached **23,914 MiB/s**
for exposure, **21,992 MiB/s** for PCM residual, and **26,756 MiB/s** for
conjugation at 1 MiB. That was **1.64–1.82× plain SIMD** across the three.
At 64 KiB, V8 exposure and conjugation reached **41,695** and **42,204
MiB/s**, or **1.81×** and **1.78×** plain SIMD.
[In-place samples and per-kernel rates](forward-results/arm64-final-input).

To reproduce the in-place comparison, set `AS_SIMD_FANOUT_MODULES` to a
separate directory, `AS_SIMD_FORWARD_LAYOUT=grouped`,
`AS_SIMD_FORWARD_HAND=2`, and `AS_SIMD_FORWARD_ALIASES=1` before building.
Set `AS_SIMD_OUTPUT_ALIAS=final-input` for measurement and reporting.
Use a stream runner built from the current `corpora/stream-order/wago.go`.
Both runners restore the original input before each timing round.

### Ryzen grouped forwarding

At 1 MiB, the explicitly selected grouped schedule reached the following
rates in MiB/s on the Ryzen 7 7800X3D, with the final output reusing the
first input.

| Engine | Exposure | PCM residual | Conjugation |
| --- | ---: | ---: | ---: |
| V8 | 25,887 (2.11× plain SIMD) | 25,762 (1.60×) | 27,509 (1.94×) |
| JavaScriptCore | 27,989 (1.91×) | 31,369 (1.99×) | 27,281 (1.71×) |
| Wago | 16,907 (1.81×) | 17,665 (2.01×) | 19,556 (1.90×) |

With separate buffers, the grouped 1 MiB schedules reached 1.47–2.07×
plain SIMD in V8, 1.76–1.93× in JavaScriptCore, and 1.78–2.02× in Wago.
The x64 runs use `AS_SIMD_FORWARD_LAYOUT=grouped` and
`AS_SIMD_FORWARD_HAND=2`.
[Separate-buffer samples](forward-results/x64-tuned), [in-place samples](forward-results/x64-final-input).

The x64 V8 and JavaScriptCore speed profiles group two dependent passes
and permit exact runtime aliases for their inputs and outputs once the
original reads are complete. At 1 MiB in V8, the final-input guard reached **1.62–1.85×** the
disjoint-only schedule on in-place calls. Separate-buffer calls stayed
within 2% with the guard enabled across all three sizes. With separate
buffers, grouped forwarding ran **1.58–1.79×** the previous optimizer
at 1 MiB.
[In-place guard](forward-results/x64-v8-final-input-guard),
[separate-buffer guard](forward-results/x64-v8-separate-guard),
[previous optimizer comparison](forward-results/x64-v8-separate-preset).

At 1 MiB in JavaScriptCore, grouped forwarding with separate buffers
reached **1.77–1.80×** the previous optimizer. Across 4 KiB, 64 KiB,
and 1 MiB, separately testing the alias guard changed throughput by
at most 1.4%.
[JavaScriptCore forwarding comparison](forward-results/x64-jsc-separate-preset),
[alias-guard comparison](forward-results/x64-jsc-separate-guard).
With the final output reusing an input, JavaScriptCore measured
27,365–33,318 MiB/s in the paired handwritten comparison at 1 MiB.
Across the three fixtures it reached 0.97–1.03× handwritten and
1.66–1.90× the prior profile.
[In-place guard comparison](forward-results/x64-jsc-final-input-guard).

### Two producers feeding a third output

The join experiment groups adjacent loops when a later loop reads the output
of both producers. The fused loop forwards both vectors and still writes the
two producer buffers. Its full-span guard preserves the original execution
for overlapping or trapping buffers.

The fixture mixes two adjusted PCM tracks and detects changes between two
frames' highlight masks. The control uses the existing grouped schedule
for the second producer and the final pass. The experiment also builds the
original three passes, a handwritten four-vector loop, and automatic
grouped and interleaved schedules. Both three-pass fused loops load eight
input vectors and write twelve output vectors per iteration.

At 4 KiB on the M4, grouped forwarding reached **2.07–2.25× plain SIMD**
across both workloads on V8 and JavaScriptCore. It gained 21–31% over the
two-pass forwarding control. At 1 MiB, the JavaScript engines reached
1.14–1.16× plain SIMD. The Wago rates at 1 MiB were as follows, in MiB/s.

| Workload | Plain SIMD | Two-pass forwarding | Handwritten | Automatic three-pass forwarding |
| --- | ---: | ---: | ---: | ---: |
| Stereo level mix | 9,460 | 12,984 | 13,674 | 14,810 |
| Frame highlight changes | 9,352 | 13,143 | 14,719 | 14,612 |

The M4 ran on AC with background activity recorded in the JavaScript
receipts. [Raw samples and per-engine comparisons](forward-results/arm64-join).

The ARM64 V8, JavaScriptCore, and Wago speed profiles and the x64 V8 and
JavaScriptCore speed profiles select grouped forwarding for a three-pass
join. The x64 Wago speed profile interleaves the stores. Set
`AS_SIMD_MAP_FORWARD_JOIN=0` to disable the selection.

On Ryzen at 1 MiB, grouped forwarding reached **1.74–1.90× plain SIMD**
on V8 and **1.78–1.87×** on JavaScriptCore. It beat the two-pass control
by 27–32% across those runtimes. Wago's interleaved schedule reached
**11,704 MiB/s** for stereo mixing and **10,674 MiB/s** for frame
highlight changes, or **1.75×** and **1.69×** plain SIMD.
[Ryzen three-pass samples](forward-results/x64-join).

```sh
arch=arm64
export AS_SIMD_FANOUT_MODULES=build/map-join
out="$AS_SIMD_FANOUT_MODULES/results-$arch"
sh corpora/map-fanout/build-join.sh "$arch-v8" "$arch-jsc" "$arch-wago"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: joined output passes $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --join 4096 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --join
```

Use the current Wago stream runner and the host's handoff interval.
The experiment uses `AS_SIMD_MAP_FORWARD_JOIN=1` with
`AS_SIMD_MAP_FORWARD=grouped` or `AS_SIMD_MAP_FORWARD=1`.
Set `AS_SIMD_FORWARD_JOIN_PROFILE=selected` to build the runtime defaults
for the targets that select this rule.

### ARM64 JavaScript defaults

The grouped schedule forwards both producer vectors to the third pass
while preserving the two independently visible output buffers. At 4 KiB
on the M4 Max, the automatic profile now reaches the following rates in
MiB/s. The previous profile disables only three-pass joining.

| Runtime | Stereo level mix | Frame highlight changes |
| --- | ---: | ---: |
| V8 | 18,443 → 32,907 | 18,734 → 32,626 |
| JavaScriptCore | 18,706 → 35,135 | 19,143 → 35,901 |

In the separate 4 KiB plain-SIMD comparisons the gains were 1.99–2.30×.
The paired handwritten comparisons reached 0.99–1.11×. At 1 MiB the gains
over the previous profile were 11–18%. At the 128-byte entry threshold
JavaScriptCore stereo mixing lost 4.2%, while the other three comparisons
gained 3.9–12.1%. Both orders showed the same direction for those four
128-byte comparisons. Timing ran on AC with background VM activity.
[Results and receipts](forward-results/arm64-arm-join).

The staged alternative retires one output stream at a time, then forwards
the same vectors to the next stage. Its Wasm issues four loads before
the first output store in each fixture, compared with eight loads in
the grouped control. Across engines and sizes it reached 0.98–1.05× the
grouped control, so the default uses grouped stores. Set
`AS_SIMD_MAP_FORWARD=staged` with `AS_SIMD_MAP_FORWARD_JOIN=1` to select it.
[Staged results and receipts](forward-results/arm64-staged).

For direct reproduction, use `AS_SIMD_FORWARD_JOIN_PROFILE=arm-join` or
`staged` with the join commands above and separate module directories.
For `arm-join`, time V8 and JavaScriptCore at 128, 1024, 4096, 65536, and
1048576 bytes. The build compares the ARM64 defaults with the join switch
unset to the timed modules byte for byte. For `staged`, time all three engines at
4096, 65536, and 1048576 bytes. The staged Wago runner uses revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`. Export that value as
`WAGO_STREAM_REVISION` for both the timing script and reporter.
Extract the raw archive into the results directory to replay a capture.

### Four-pass fork and join

The four-pass matcher follows an intermediate through two branches to a
final join. The join must read at least two earlier outputs and transitively
depend on all four passes. The fused loop forwards the intermediate and
both branches through vector locals while storing every output. The
four-vector group reads eight source vectors and writes sixteen outputs.
The source compares stereo clipping bands and a luma exposure band against
plain SIMD, handwritten four-vector fusion, and the previous optimizer.

The first version fused all eligible sizes. At 4 KiB, it beat the previous
JavaScript profiles by 30–33%, then lost 9–11% at 1 MiB. The ARM64 speed
profiles now select four-pass fusion from 1 to 4 KiB, inclusive. They
retain the previous optimizer's partial fusion outside that range and
when the complete-span guard rejects a call.
[Unbounded comparison](forward-results/arm64-diamond).

The following are paired 4 KiB throughput rates in MiB/s on M4 Max.
Each arrow compares the prior optimizer with the adaptive build.

| Runtime | Stereo clipping bands | Frame exposure band |
| --- | ---: | ---: |
| V8 | 18,573 → 24,660 | 18,667 → 24,359 |
| JavaScriptCore | 19,761 → 26,276 | 20,044 → 26,656 |
| Wago | 7,272 → 7,769 | 7,311 → 7,654 |

At 4 KiB, the adaptive builds reached 2.12–2.32× plain SIMD on V8 and
JavaScriptCore and 1.30–1.34× on Wago. The direct handwritten comparisons
reached 0.99–1.02× on V8 and JavaScriptCore and 0.96× on Wago. At 1 MiB
all six results stayed within 3% of the prior optimizer. At 128 bytes the
frame workload lost 8.8% on V8 and 5.2% on JavaScriptCore. JavaScriptCore's
4,112-byte frame rate lost 11.8%, with one order down 21.8% and the other
down 0.6%. Timing ran on AC with background processes recorded in the
receipts.
[Adaptive comparison and raw timings](forward-results/arm64-diamond-adaptive).

Use the three-pass commands above with `AS_SIMD_FORWARD_JOIN_PROFILE`
set to `diamond` or `diamond-adaptive`, and substitute `--diamond` in
the measurement and report commands. Use Wago revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0` and export it as
`WAGO_STREAM_REVISION`. The adaptive capture uses 128, 1008, 1024, 4096,
4112, 65536, and 1048576 bytes. The build verifies the ARM64 default Wasm
against the measured adaptive artifacts and checks every output with scalar
oracles, tails, aliases, and partial writes before traps. Set
`AS_SIMD_MAP_FORWARD_JOIN=1` to preserve the previous three-pass limit,
`4` for the unbounded four-pass schedule, or `0` to disable joining.

### Forwarding output into statistics

The statistics experiment keeps the same output stores and feeds peak
and threshold reductions from the vectors already in registers.
The fixtures mix and meter PCM or blend and meter 16-bit luminance.
A reduction that depends on another reduction's completed value stays
after the fused loop. Overlapping and trapping calls use the original
execution order.

`AS_SIMD_MAP_FORWARD_REDUCE=1` counts each 16-bit lane mask with a scalar
popcount. The `pack` setting narrows four masks and uses one popcount per
four vectors. The build checks the exact number of loads, stores, and
popcounts in each variant. The control forwards the output vectors
between the two maps and runs both reductions separately.

On M4 at 1 MiB, the scalar-popcount fused schedule reached 2.24× and
2.36× plain SIMD on V8 for the PCM and luminance workloads. It reached
2.15× and 2.29× on JavaScriptCore. Packing the counts improved both
workloads further. The direct packed comparisons measured these rates
in MiB/s.

| Engine | PCM scalar counts | PCM packed counts | Luminance scalar counts | Luminance packed counts |
| --- | ---: | ---: | ---: | ---: |
| V8 | 18,729 | 22,716 | 20,668 | 23,878 |
| JavaScriptCore | 16,282 | 20,759 | 17,952 | 23,166 |
| Wago | 11,061 | 13,632 | 11,437 | 14,281 |

On Wago, the packed schedule was **2.17–2.29× plain SIMD** and
**1.35–1.36× handwritten SIMD** at 1 MiB. The M4 ran on AC with
background activity recorded in the JavaScript receipts.
[Raw samples and per-engine comparisons](forward-results/arm64-statistics).

ARM64 and x64 speed profiles for V8, JavaScriptCore, and Wago forward
two dependent maps into a vector summary and an independent 16-bit
lane count over the final output. The first ARM64 defaults selected
packing, and x64 selects direct scalar counts. An architecture target
alone, including `AS_SIMD_TARGET=native`, still selects these schedules.
Set `AS_SIMD_MAP_FORWARD_REDUCE=0` to disable the trailing-statistics rule.

The selected defaults measured the following at 1 MiB. These rates
come from the direct plain-SIMD comparison.

| Engine | PCM plain SIMD | PCM as-simd | Luminance plain SIMD | Luminance as-simd |
| --- | ---: | ---: | ---: | ---: |
| V8 | 8,504 | 22,882 (2.69×) | 8,622 | 23,392 (2.71×) |
| JavaScriptCore | 7,808 | 20,904 (2.68×) | 7,889 | 22,927 (2.91×) |
| Wago | 6,151 | 13,741 (2.23×) | 6,168 | 14,150 (2.29×) |

The paired handwritten comparisons put the defaults **24–39% ahead**
across the six engine and workload combinations.
[Default-profile samples](forward-results/arm64-statistics-selected).

On Ryzen at 1 MiB, the scalar-count schedule reached **2.20–2.85× plain
SIMD**. The packed variant could help individual cases, but did not win
consistently across workloads. The following rates use the scalar-count
schedule and compare it with plain SIMD in MiB/s.

| Engine | PCM plain SIMD | PCM fused | Luminance plain SIMD | Luminance fused |
| --- | ---: | ---: | ---: | ---: |
| V8 | 7,330 | 16,133 | 7,616 | 18,268 |
| JavaScriptCore | 7,668 | 18,814 | 8,582 | 20,586 |
| Wago | 4,174 | 11,011 | 4,302 | 12,251 |

[Ryzen statistics samples](forward-results/x64-statistics).

```sh
arch=arm64
export AS_SIMD_FANOUT_MODULES=build/map-forward-statistics
out="$AS_SIMD_FANOUT_MODULES/results-$arch"
sh corpora/map-fanout/build-statistics.sh "$arch-v8" "$arch-jsc" "$arch-wago"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: forwarded output statistics $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --statistics 4096 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --statistics
```

Use the current Wago stream runner and the host's handoff interval.
To reproduce the archived ARM64 default-profile builds, use revision
`0dd285ef`, set `AS_SIMD_FORWARD_STATS_PROFILE=selected`, and use a
separate output directory. The control in that comparison disables
only the trailing-statistics rule.

Set `AS_SIMD_FORWARD_STATS_PROFILE=portable` to build the same Wasm
for each runtime with the architecture and engine unset. At 1 MiB on
the M4, portable scalar counts reached **1.78–2.44× plain SIMD**.
The portable packed schedule reached **23,166–25,814 MiB/s** in V8,
**21,310–22,991 MiB/s** in JavaScriptCore, and **14,048–14,257 MiB/s**
in Wago across the two fixtures.
[Portable M4 samples](forward-results/arm64-statistics-portable).

At 1 MiB on Ryzen, the same portable scalar-count build reached
15,036–15,876 MiB/s on V8 (2.09–2.12× plain SIMD) and
16,481–19,094 MiB/s on JavaScriptCore (2.19–2.28×). Wago reached
9,795–10,739 MiB/s (2.37–2.51×).
[Portable Ryzen samples](forward-results/x64-statistics-portable).

#### Halfword counts in forwarded maps

The ARM64 V8, JavaScriptCore, and Wago speed profiles now accumulate
halfword predicate counts for up to 128 vectors before widening
and summing the lane totals. Both output stores remain in the fused
loop. The grouped loop has no scalar population counts, and the
tail still uses the original per-vector count. Tests cover full-lane
comparison masks, arbitrary sign bits, overlapping spans, and
memory traps.

At 1 MiB on M4 Max, the paired packed → batched measurements were as
follows, in MiB/s per input stream.

| Engine | PCM statistics | Luminance statistics |
| --- | ---: | ---: |
| V8 | 23,366 → 25,035 | 24,427 → 25,032 |
| JavaScriptCore | 21,194 → 24,105 | 23,898 → 26,452 |
| Wago | 13,119 → 16,156 | 13,682 → 16,966 |

Both workloads improved at 4 KiB, 64 KiB, 1 MiB, and 4 MiB. At
1 MiB the batched builds reached 2.59–3.25× plain SIMD and
1.41–1.65× handwritten SIMD across the engines. The M4 ran on
AC power with background VM and desktop activity.
[Paired samples](forward-results/arm64-statistics-batched).

Use the statistics commands above with
`AS_SIMD_FORWARD_STATS_PROFILE=batched` and
`AS_SIMD_FANOUT_MODULES=build/map-forward-batched`. The `control`
build uses `pack`, and the candidate uses `batch-sum` for
`AS_SIMD_MAP_FORWARD_REDUCE`.

#### Independent integer extrema

The ARM64 Wago speed profile uses two independent peak accumulators
in the four-vector forwarded loop and merges them before the tail.
The rule matches signed or unsigned integer SIMD min and max. Each
accumulator starts with the original seed. Floating-point reductions
and recurrences that read the accumulator inside the input expression
retain their existing order.

At 1 MiB, Wago's PCM rate rose from 16,574 to **17,068 MiB/s** and
luminance from 17,796 to **19,027 MiB/s**, gains of 3% and 7%.
At 64 KiB the gains were 3% and 6%. Four accumulators cut Wago's
1 MiB PCM rate by 8%. JavaScript results for both widths varied
by workload and size. The M4 ran on AC power with background VM
and desktop activity. [Two- and four-chain samples](forward-results/arm64-extrema).

To replay each experiment, set `AS_SIMD_FORWARD_STATS_PROFILE=extrema`
and `AS_SIMD_MAP_SPLIT_EXTREMA` to `2` or `4`. Use the statistics
build and sweep commands above with a separate module directory per
width. The control uses one accumulator. Set
`AS_SIMD_MAP_SPLIT_EXTREMA=0` to override the Wago default.

## Independent output passes

These fixtures perform two operations over the same input in separate loops.
They generate an exposure adjustment and highlight mask, a PCM mix and
residual, or complex gain and conjugation. Each input program uses only
AssemblyScript SIMD intrinsics.

The experimental transform recognizes adjacent counted loops with a shared
input and distinct outputs. It checks all memory spans at entry and keeps
the original loop order if a write could overlap any other span or if an
access could trap. The check script compares entire memory regions after
both successful and trapping calls.

| Build | Schedule |
| --- | --- |
| Plain | Original independent SIMD loops |
| Hand, hand4 | Handwritten shared loads with one or four vectors per iteration |
| Hand-mixed | Four vectors per iteration with GP conjugation |
| Interleaved | Automatic shared SIMD loads with one vector per iteration |
| Grouped | Automatic shared SIMD loads with four vectors per iteration |
| Mixed | Grouped with word loads, Boolean operations and stores for the conjugate |
| Extract | Mixed with the words extracted from the shared SIMD loads |

The x64 speed profiles for V8, JavaScriptCore, and Wago select grouped
SIMD for two outputs at 1 KiB and above. Set `AS_SIMD_MAP_OUTPUTS=0` to
disable this rule. Values `1`, `4`, `mixed`, and `extract` force the
experimental schedules, which admit up to four outputs.

Use the [pinned input and compiler](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_STREAM_RUNNER`
for Wago measurements.

```sh
npm run build:transform
arch=x64
sh corpora/map-fanout/build.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: independent outputs' -- \
  sh corpora/map-fanout/measure.sh "$arch" v8 build/twitter.min.json build/map-fanout/results
```

Use `jsc` for Bun and `wago` for the Wago runner. Use `arm64` on Apple
Silicon. The harness checks both outputs and captures nine timed rounds
in each module order at 1 KiB, 64 KiB, and 1 MiB. Throughput uses the
byte length of one input span.

`node corpora/map-fanout/report.mjs build/twitter.min.json` verifies the
archived samples against the rebuilt modules and prints the paired rates.
Pass the capture directory as the last argument for a fresh run.

Pass `--direct` after the output directory to compare the grouped SIMD
experiment directly with handwritten four-vector SIMD over the size
sweep. Use `--preset` for the automatically selected schedule. Give
the report the same mode after the capture directory.

### Ryzen 7 7800X3D results

The x64 default builds measured the following at 64 KiB across the three
fixtures. Throughput is the geometric mean in MiB/s. The handwritten
comparison pairs the generated loop directly with the four-vector
handwritten loop.

| Runtime | Plain SIMD | Automatic SIMD | Speedup | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 15,251 | 29,597 | 1.94× | 1.50× |
| JavaScriptCore | 16,334 | 30,107 | 1.84× | 1.05× |
| Wago | 10,384 | 19,168 | 1.85× | 1.23× |

At the 1 KiB cutoff, the default reached 1.78× plain SIMD on V8,
1.68× on JavaScriptCore and 1.12× on Wago. At 256 bytes the original
loop path was within 3% of plain SIMD across the three geometric means.
Forcing the grouped experiment at 64 bytes reached 0.88× plain SIMD on
JavaScriptCore. Across the full 24-program cohort, the three x64
profiles compiled to the same Wasm with the new rule on and off.
[Default-build samples](preset-results), [grouped-loop size sweep](hand-direct).

Rates are MiB/s of input at 64 KiB. The JavaScript runtimes ran the
handwritten four-vector loop and grouped automatic loop in separate
comparisons with plain SIMD.

| Runtime | Operation | Plain SIMD → grouped SIMD | Handwritten four-vector SIMD |
| --- | --- | ---: | ---: |
| V8 | Exposure and highlights | 14,129 → 30,203 | 16,417 |
| V8 | PCM mix and residual | 16,765 → 28,136 | 21,496 |
| V8 | Complex gain and conjugation | 16,358 → 33,378 | 20,016 |
| JavaScriptCore | Exposure and highlights | 16,025 → 30,091 | 27,558 |
| JavaScriptCore | PCM mix and residual | 15,032 → 27,642 | 26,450 |
| JavaScriptCore | Complex gain and conjugation | 17,150 → 32,776 | 31,451 |
| Wago | Exposure and highlights | 10,728 → 19,103 | 15,041 |
| Wago | PCM mix and residual | 9,261 → 18,064 | 15,427 |
| Wago | Complex gain and conjugation | 11,415 → 22,242 | 17,700 |

The grouped SIMD schedule gained 1.68–2.14× across these nine
comparisons. Mixed complex gain and conjugation reached **21,047 MiB/s
on V8, 23,384 MiB/s on JavaScriptCore, and 16,011 MiB/s on Wago**.
It beat plain SIMD in each paired run. Grouped SIMD was faster on all
three engines. [Ryzen samples](results).

### M4 Max results

Throughput in MiB/s for complex gain and conjugation. Each JavaScript
comparison has a separate plain SIMD baseline. The rightmost column
measures the automatic mixed mode with two GP loads and stores.

| Runtime | Input | Plain SIMD → grouped SIMD | Plain SIMD → mixed |
| --- | ---: | ---: | ---: |
| V8 | 64 KiB | 23,775 → 25,534 | 24,117 → 10,134 |
| JavaScriptCore | 64 KiB | 30,106 → 11,680 | 29,868 → 10,357 |
| Wago | 64 KiB | 13,844 → 10,360 | 13,844 → 16,663 |
| V8 | 1 MiB | 24,912 → 28,041 | 24,282 → 9,435 |
| JavaScriptCore | 1 MiB | 25,079 → 10,608 | 24,676 → 9,285 |
| Wago | 1 MiB | 13,870 → 10,157 | 13,870 → 17,554 |

Wago's 64 KiB mixed rate came within 1% of the handwritten mixed loop
(16,758 MiB/s). Its one-vector SIMD schedule reached 17,505 MiB/s at
1 MiB. The grouped SIMD schedule gained 1.46–1.57× on all three 1 KiB
JavaScriptCore workloads, then regressed on all three at 64 KiB. The
ARM64 profile leaves every schedule opt-in. These samples capture aggregate
throughput across calls. [M4 samples](results).

### Forwarding rendered samples into a GP fingerprint

[`forward-fingerprint.ts`](forward-fingerprint.ts) has two ordinary
SIMD loops. The first writes saturated PCM, limited-range luma, or a
rounded stereo mix. The second reads that output and writes a wrapping
64-bit fingerprint for each word. The optimizer uses the rendered SIMD
value directly for the fingerprint. Two GP lanes execute the multiply
and xor chains, so the hot loop never reloads the rendered bytes. Both
outputs remain available to the caller. The fast path checks full
memory spans and requires disjoint outputs. The source loops handle
aliases and partial writes before traps.

These M4 Max rates are MiB/s per input at 1 MiB. Stock SIMD,
handwritten GP/SIMD, and grouped SIMD on the JavaScript engines come
from separate pairs. Wago combines medians from forward and reverse
module orders.

| Runtime | Output | Stock SIMD | Handwritten | Grouped SIMD | Forwarded GP |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM | 8,418 | 14,592 | 8,539 | 17,061 |
| V8 | Luma | 8,909 | 14,940 | 8,906 | 16,808 |
| V8 | Stereo | 6,443 | 14,111 | 8,444 | 16,390 |
| JavaScriptCore | PCM | 9,390 | 15,961 | 9,341 | 18,568 |
| JavaScriptCore | Luma | 9,311 | 15,535 | 9,764 | 18,420 |
| JavaScriptCore | Stereo | 7,695 | 15,066 | 9,391 | 17,741 |
| Wago | PCM | 7,722 | 10,676 | 7,009 | 9,063 |
| Wago | Luma | 7,357 | 10,106 | 7,441 | 8,706 |
| Wago | Stereo | 6,456 | 5,211 | 6,891 | 8,068 |

V8 uses four-block groups. JavaScriptCore uses eight, with a four-block
group for its narrower stereo producer. The first Wago schedule used
eight blocks with separate byte pointers and two GP fingerprint stores. The
staggered experiment issued each block's fingerprint after the next
block's SIMD store. It had mixed results, so the defaults group the
SIMD outputs before the GP stores. TurboFan produced `sqadd` for the
PCM samples, lane-to-GP moves from those same values, and scalar
`mul` instructions for the fingerprints. Same-cycle issue remains
unverified.
The host was on AC power with background virtualization and indexing.
[Samples and host snapshots](forward-fingerprint-arm64.tar.gz).

The builds match independent integer and sample oracles. The
original V8 and Wago modules matched the measured profiles byte for
byte, and the JavaScriptCore function bodies match the corresponding
four- or eight-block builds.

```sh
npm run build:transform
sh corpora/map-fanout/forward-fingerprint.sh build arm64
sh corpora/json-as/digit-runs/build-wago.sh build/forward-word-fingerprint/wago-runner
git -C ../json-as show 6714ad630d129b00c2d8f9d9964daf49fd88419a:assembly/__benches__/payloads/twitter.min.json \
  > build/twitter.min.json
python3 ~/benchmark-lock.py --wait --owner 'as-simd: output fingerprints' -- \
  sh corpora/map-fanout/forward-fingerprint.sh measure arm64 build/twitter.min.json
```

Set `AS_SIMD_MAP_FORWARD_WORDS=0` to disable the GP forwarding schedule,
select a width with `1`, `2`, `4`, or `8`, or use `stagger4` to
reproduce the staggered ordering.

#### Shared byte index and packed fingerprint stores

The ARM64 Wago profile now advances one byte index for all four spans.
Each pair of GP fingerprints becomes one 128-bit store. The data schedule
still uses eight independent SIMD outputs followed by the GP computations.
The unchanged bounds and overlap checks select the original loops for
unsafe spans. The V8 and JavaScriptCore defaults retain their original store
schedules after the alternate layouts generally reduced throughput.

The Wago rates below are MiB/s per input at 1 MiB, using the geometric
mean of forward and reverse median rates on M4 Max with background
virtualization. At 64 KiB the new schedule gained 5.5–8.0% over the
previous Wago schedule. The handwritten PCM and luma kernels still lead
on Wago.

| Output | Stock SIMD | Handwritten | Separate pointers and GP stores | Shared index and packed stores |
| --- | ---: | ---: | ---: | ---: |
| PCM | 7,624 | 10,486 | 8,791 | 9,467 |
| Luma | 7,496 | 10,202 | 8,783 | 9,362 |
| Stereo | 6,466 | 5,192 | 8,076 | 8,553 |

[V8, JavaScriptCore, and Wago samples and host snapshots](forward-fingerprint-schedule-arm64.tar.gz).

```sh
export AS_SIMD_FORWARD_FINGERPRINT_SUITE=schedule
sh corpora/map-fanout/forward-fingerprint.sh build arm64
sh corpora/json-as/digit-runs/build-wago.sh build/forward-word-schedule/wago-runner
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fingerprint store scheduling' -- \
  sh corpora/map-fanout/forward-fingerprint.sh measure arm64 build/twitter.min.json
```

### Forwarding rendered rows into sliding windows

[`forward-windows.ts`](forward-windows.ts) runs two ordinary AssemblyScript
SIMD loops. The first publishes an adjusted luma row, a saturated PCM mix,
or a depth row. The second applies a three-tap sliding window to that row.
The fused loop keeps adjacent rendered vectors in registers and builds
each shifted input with a constant shuffle. It still publishes the rendered
buffer and reads the caller's right-hand padding for the final output
vector. The original loops handle overlapping spans and preserve the
writes that precede a trap at the end of memory.

The sweep compares four register schedules and a version that reloads the
intermediate buffer. The eight-vector register schedule reached
1.68–1.78× plain SIMD on ARM64 Wago at 1 MiB. On V8 it reached 1.16–1.20×
and on JavaScriptCore it reached 1.02–1.15×. The small group and reload
schedules frequently lost throughput on the JavaScript engines.
[Width sweep samples](forward-windows-arm64.tar.gz).

The ARM64 engine presets select eight vectors from 4 KiB upward.
The 4,080-byte tests stayed within 2% of the previous transform, while
at 4,096 bytes the new schedule reached 1.46–1.89× stock SIMD on the
JavaScript engines and 1.31–1.36× on Wago.

These tuned rates are MiB/s per input at 1 MiB, in luma, PCM, and depth
order. JavaScript rates against stock and handwritten SIMD come from
separate paired processes. On Wago, the eight-vector loop with memory
reloads reached 12,302, 12,167, and 12,020 MiB/s. Register forwarding
was 43–53% faster than those variants.

| Runtime | Stock SIMD | Automatic register forwarding | Speedup vs. stock | Automatic / handwritten, direct |
| --- | --- | --- | --- | --- |
| V8 | 20,079 / 19,710 / 20,087 | 23,530 / 23,429 / 23,449 | 1.17–1.19× | 1.00× |
| JavaScriptCore | 21,208 / 21,060 / 21,800 | 23,934 / 23,674 / 23,903 | 1.10–1.13× | 1.00× |
| Wago | 10,255 / 10,482 / 10,604 | 17,583 / 18,185 / 18,332 | 1.71–1.73× | 1.03× / 0.97× / 0.94× |

Set `AS_SIMD_MAP_FORWARD_WINDOW=0` to compare the previous transform.
The existing 24-program build was byte-identical with this pass on and
off. [Tuned samples and host snapshots](forward-windows-tuned-arm64.tar.gz).

```sh
npm run build:transform
suite=map-forward-windows-tuned
sh corpora/map-fanout/build-windows.sh arm64 "$suite"
root=build/$suite
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-runner"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: forwarded windows' -- \
  sh corpora/stream-cursors/measure-tiles.sh arm64 build/twitter.min.json \
  "$root/results" "$root/wago-runner/wago" --"$suite" 4080 4096 65536 1048576
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$root/results"
```

Use `map-forward-windows` and sizes `65536 1048576` for the width sweep. The build
checks the source-byte oracle, both output buffers, aliases, and memory
traps. It also checks that the tuned module matches the selected default
byte for byte.

### Packed integer output with a SIMD sibling

Two additional programs produce an image preview or PCM mix and a
per-word fingerprint. Saturating image or PCM arithmetic stays in SIMD.
The fingerprint is wrapping integer arithmetic on 64-bit words.
The input program expresses both outputs with AssemblyScript SIMD
intrinsics. A separate handwritten loop gives the comparison in each
register class.

The experimental `words2` and `words` schedules use two or four vectors
per loop group. They implement the fingerprint with GP loads,
arithmetic, and stores. `word-pack` extracts the two words from the
shared SIMD load and packs the computed words into a vector before
storing. It uses the same number of memory accesses as grouped SIMD.

```sh
npm run build:transform
arch=x64
sh corpora/map-fanout/build-fingerprint.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fingerprint maps' -- \
  sh corpora/map-fanout/measure.sh "$arch" v8 build/twitter.min.json build/map-fanout/fingerprint-results --fingerprint
node corpora/map-fanout/report.mjs build/twitter.min.json build/map-fanout/fingerprint-results --fingerprint
```

On M4 V8 at 64 KiB, a TurboFan-only run using `node --no-liftoff` measured
**14,921 → 16,266 MiB/s** from plain SIMD to the four-vector GP/SIMD
schedule for PCM mix and fingerprint. Against grouped SIMD in a separate
comparison, it measured **10,255 → 15,922 MiB/s**. The image fixture in
the same batch went from **12,086 to 9,664 MiB/s** against plain SIMD.
Pass `--no-liftoff` to Node before the runner path to reproduce the tier
control. [Paired TurboFan-only samples](fingerprint-v8-tier).

V8's optimized ARM64 code for the mixed PCM loop interleaves SIMD
saturating addition (`sqadd`) and GP 64-bit multiplication (`mul x`).
Grouped SIMD expands the word multiplication into multiple vector
operations. The original SIMD loop remains present as the guarded
fallback in the mixed binary. To reproduce the trace, use `wasm-tools
dump` to look up the exported `mixFingerprint` function index and run
Node with `--no-liftoff --print-wasm-code
--print-wasm-code-function-index=<index>` before calling that export.
[Grouped SIMD disassembly](fingerprint-v8-tier/arm64-v8-grouped-mix-turbofan.txt.gz),
[mixed disassembly](fingerprint-v8-tier/arm64-v8-words-mix-turbofan.txt.gz).

The normal-tier M4 runs gave these 64 KiB rates in MiB/s, comparing
plain SIMD with the four-vector mixed schedule.

| Runtime | Image preview and fingerprint | PCM mix and fingerprint |
| --- | ---: | ---: |
| V8 | 12,667 → 9,809 | 16,029 → 17,641 |
| JavaScriptCore | 17,905 → 10,269 | 15,372 → 17,117 |
| Wago | 11,530 → 13,231 | 10,763 → 11,599 |

For PCM at 64 KiB, automatic GP/SIMD matched handwritten GP/SIMD
within 1% on the JavaScript engines. The handwritten Wago loop reached
14,022 MiB/s in the same batch. [Normal-tier samples](fingerprint-results).

On Ryzen at 64 KiB, the four-vector mixed schedule beat grouped SIMD
for both programs on JavaScriptCore. Grouped SIMD won on V8 and Wago.
Each JavaScript comparison has a separately paired grouped baseline.

| Runtime | Image preview and fingerprint | PCM mix and fingerprint |
| --- | ---: | ---: |
| V8 | 19,995 → 15,386 | 18,094 → 10,808 |
| JavaScriptCore | 13,571 → 15,875 | 13,372 → 15,719 |
| Wago | 14,549 → 11,078 | 13,080 → 9,696 |

On Ryzen JavaScriptCore, the mixed builds also beat plain SIMD, at
**9,006 → 14,514 MiB/s** for image and **8,605 → 14,642 MiB/s** for PCM.
They beat handwritten GP/SIMD by 16% and 31% in the direct comparisons.
[Ryzen samples](fingerprint-results).

With `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc` at `-O3`, the compiler
selects the four-vector mixed schedule for a two-output group when one
operation contains a lowerable `i64x2.mul` and its sibling stays in SIMD.
The existing entry guard applies from 1 KiB onward. Explicit schedule
flags override the selection. Use `--fingerprint-default` with the
measurement script and `--fingerprint` with the verifier to check the
unmodified default build.

At 64 KiB on Ryzen JavaScriptCore, the default image loop reached
**14,706 MiB/s** from **8,985 MiB/s**. The PCM loop reached
**15,163 MiB/s** from **8,611 MiB/s**. In separate paired comparisons,
the default was 1.16× and 1.21× grouped SIMD, and 1.20× and 1.35× the
handwritten mixed loops. At 512 bytes the default reached 0.96–1.00×
plain SIMD. [Default-build samples](fingerprint-default-results).

#### Sharing input loads between register classes

`word-extract` loads each shared input as a vector and extracts its
two GP words for the fingerprint. `word-gather` loads the GP words
and assembles the vector for the preview or PCM mix. Both store the
fingerprint as two GP words. The existing `words` schedule loads the
input separately for each register class, and `word-pack` also
assembles the fingerprint into a vector before storing it.

```sh
npm run build:transform
arch=x64
AS_SIMD_FINGERPRINT_SUITE=sources sh corpora/map-fanout/build-fingerprint.sh "$arch-v8" "$arch-jsc" "$arch-wago"
out=build/map-fanout/fingerprint-sources/results-x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: shared fingerprint inputs' -- \
  sh corpora/map-fanout/measure.sh "$arch" jsc build/twitter.min.json "$out" --fingerprint-sources
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-sources
```

Use `arm64` on Apple Silicon. The Wago suite uses the stream runner
with support for `map-fingerprint-sources`.

On M4 V8 at 64 KiB, sharing the scalar loads for image preview
and fingerprint reached **20,907 MiB/s**, **1.65× plain SIMD**.
Separate paired runs reached **2.02×** the schedule that loaded
the input separately and **1.07×** handwritten shared loads.
At 1 MiB it reached **1.40× plain SIMD**. The PCM variant uses
two inputs and reached **0.93× plain SIMD** at 64 KiB with this
schedule. [M4 shared-load timings](fingerprint-source-results).

ARM64 V8 selects `word-gather` at `-O3` for matching pairs with one
shared input, an integer-word multiplication in one output, and SIMD
arithmetic in the other. The entry guard starts at 1 KiB. Replacing
`--fingerprint-sources` with `--fingerprint-sources-default` in the
measurement command and selecting `v8` runs the default build. Keep
`--fingerprint-sources` for the reporter.

In the default-build capture on M4 V8, the 64 KiB preview ran at
**21,270 MiB/s** versus **12,870 MiB/s** for plain SIMD (**1.65×**).
A separate pairing measured **1.06×** the handwritten schedule at
64 KiB and **0.90×** at 1 MiB. The 1 MiB comparison with plain
SIMD reached **1.46×**. [M4 default-build samples](fingerprint-source-results).

On Ryzen V8 at 64 KiB, `word-extract` reached **15,980 MiB/s** for
the preview and **13,322 MiB/s** for the PCM mix. These were **1.84×**
and **1.24×** plain SIMD in matched comparisons. The corresponding
`word-gather` rates were **14,086** and **10,852 MiB/s**.
[Ryzen shared-load samples](fingerprint-source-results).

Ryzen JavaScriptCore reached **16,974 MiB/s** for the 64 KiB preview
and **13,766 MiB/s** for the mix with `word-extract`, **1.90×** and
**1.64×** plain SIMD. In a separate comparison with the existing
two-load schedule, extracting words gained 12% on the preview and
lost 15% on the mix. [JavaScriptCore samples](fingerprint-source-results).

Use `--fingerprint-shared-compare` to pair `word-extract` with the
current default, handwritten shared loads, and `word-gather`. The
reporter continues to use `--fingerprint-sources`.
At 64 KiB on Ryzen V8, `word-extract` reached **1.35×** the
handwritten preview and **1.30×** the handwritten PCM mix in paired
runs. The default grouped schedule was faster in separate pairs:
`word-extract` reached **0.84×** the default on the preview and
**0.76×** on the mix. [Direct Ryzen comparisons](fingerprint-shared-compare-results).

At 64 KiB on Ryzen Wago, the grouped SIMD build reached **14,037 MiB/s**
for the preview and **12,601 MiB/s** for the PCM mix. Extracting words
from vectors reached **11,831** and **10,188 MiB/s**, respectively.
[Ryzen Wago schedule comparison](fingerprint-source-results).

#### Shared loads for shifted fingerprints

The packed output schedules also lower constant 64-bit lane shifts into
GP shifts. The fingerprint path can select upper bits after a
multiplication while the preview or audio mix consumes the same input
in SIMD. The shift count retains WebAssembly's modulo-64 behavior.
The test compares the transformed kernels with plain SIMD on block tails,
overlapping buffers, and memory-boundary traps.

```sh
npm run build:transform
arch=arm64
export AS_SIMD_FINGERPRINT_MODULES=build/map-fanout/fingerprint-shifted
AS_SIMD_FINGERPRINT_SUITE=shifted sh corpora/map-fanout/build-fingerprint.sh "$arch-v8" "$arch-jsc" "$arch-wago"
out="$AS_SIMD_FINGERPRINT_MODULES/results-$arch"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: shifted fingerprint $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --fingerprint-sources
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-sources
```

On M4 V8, the default shifted preview reached **20,707 MiB/s** at
64 KiB and **19,281 MiB/s** at 1 MiB, **1.67×** and **1.56×** plain
SIMD. Separate pairs measured **1.08×** and **1.04×** handwritten
shared loads. The two-input PCM mix measured within 3% of plain
SIMD in the default comparison. Forcing shared GP loads on that mix
reached **0.84×** plain SIMD at 1 MiB.
[M4 default-build samples](fingerprint-shifted-default-results),
[M4 schedule sweep](fingerprint-shifted-results).

#### Full fingerprint finalizer

This variant uses the MurmurHash3 64-bit finalizer on each input word.
Three xor-shifts and two wrapping multiplications share intermediate
values. The optimizer lowers those intermediates to GP registers when
all their reads are contained in the same output expression. The preview
or PCM mix still uses SIMD.

```sh
arch=arm64
export AS_SIMD_FINGERPRINT_MODULES=build/map-fanout/fingerprint-finalizer
AS_SIMD_FINGERPRINT_SUITE=finalizer sh corpora/map-fanout/build-fingerprint.sh "$arch-v8" "$arch-jsc" "$arch-wago"
out="$AS_SIMD_FINGERPRINT_MODULES/results-$arch"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: full fingerprint $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --fingerprint-sources 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-sources
```

M4 results for 1 MiB, in MiB/s. V8 and JavaScriptCore use the
`word-extract` profile. Wago uses `words`.

| Runtime | Preview, plain SIMD → mixed | PCM mix, plain SIMD → mixed |
| --- | ---: | ---: |
| V8 | 9,084 → 19,197 (2.11×) | 8,309 → 14,593 (1.76×) |
| JavaScriptCore | 9,570 → 19,766 (2.07×) | 8,425 → 14,608 (1.73×) |
| Wago | 7,558 → 11,243 (1.49×) | 7,026 → 8,211 (1.17×) |

In the paired gather comparison, the optimizer beat the handwritten gather
loop by 13% on the V8 preview and 10% on the V8 PCM mix. On Wago, the
handwritten `hand-words` loop reached 11,550 MiB/s on the preview and
9,080 MiB/s on the mix. [M4 schedule sweep](fingerprint-finalizer-results).

For the default ARM64 V8 build at `d579a770`, pass
`--fingerprint-sources-default` to the measurement script and keep
`--fingerprint-sources` for the reporter. At 1 MiB the default preview
reached 18,246 MiB/s versus 8,652 MiB/s for plain SIMD (2.11×). It ran
14% faster than handwritten gather in their paired run. The default
PCM mix retains the native schedule and measured 8,131 MiB/s versus
8,078 MiB/s for plain SIMD. [M4 default-build samples](fingerprint-finalizer-default-results).

At `9d91a25f`, the ARM64 V8 and JavaScriptCore defaults extract GP words from
the vectors the SIMD path has already loaded when the GP path contains
at least two wrapping multiplications and reuses local intermediates.
V8 retains its existing gather schedule for the one-input preview.

Paired default-build results on M4 at 1 MiB, in MiB/s.

| Runtime | Preview, plain SIMD → default | PCM mix, plain SIMD → default |
| --- | ---: | ---: |
| V8 | 8,480 → 17,616 (2.08×) | 7,769 → 13,519 (1.74×) |
| JavaScriptCore | 9,091 → 19,117 (2.10×) | 8,234 → 14,459 (1.76×) |

Against the previous default in a direct paired run, the PCM mix reached
1.76× on V8 and 1.73× on JavaScriptCore. In a separate paired run at 1 MiB,
the default PCM mix beat handwritten word loads by 16% on V8 and 20%
on JavaScriptCore. To reproduce the default pairs, use
`--fingerprint-sources-default` on ARM64 with `v8` and `jsc`, then verify
with `--fingerprint-sources`. For the previous-default comparison,
rebuild commit `d579a770` using the finalizer suite. Copy each older
`default.wasm` beside its current counterpart as `previous.wasm` and
run `corpora/applications/run.mjs` in both module orders with a
33,554,432-byte round and two outputs. Save the samples as
`arm64-<engine>-previous-to-default-<order>-<bytes>.jsonl`, with
`forward` putting the previous module first.

The M4 ran on AC power with concurrent VM and desktop activity. The raw
samples record host activity and runtime versions. [M4 automatic schedule samples](fingerprint-autoselect-results).

#### Wago word pipeline

The ARM64 Wago default starts independent 64-bit lane chains across four
blocks before issuing the SIMD work. It then finishes those chains and
stores the hashes. One byte offset advances every input and output.
The fast path requires disjoint, in-bounds spans.

At 1 MiB on M4 with Wago `227dfd64`, the default preview reached
**13,548 MiB/s (1.73× plain SIMD)** and beat handwritten word loads by
13%. The PCM mix reached **8,967 MiB/s (1.21× plain SIMD)**. The
handwritten PCM loop reached 9,488 MiB/s. The separate pipelines and
offset controls use the same input and output layouts.

Build the runner from [the pinned Wago checkout](../stream-order/README.md#reproduce).
Rebuild the finalizer suite at `9d91a25f` and copy each older
`default.wasm` beside the current build as `previous.wasm`.

```sh
arch=arm64
export WAGO_STREAM_RUNNER=/path/to/stream-order-wago
AS_SIMD_FINGERPRINT_SUITE=pipeline sh corpora/map-fanout/build-fingerprint.sh "$arch-wago"
out=build/map-fanout/fingerprint-pipeline/results-$arch
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Wago word pipeline' -- \
  sh corpora/map-fanout/measure.sh "$arch" wago build/twitter.min.json "$out" --fingerprint-pipeline 4096 65536 1048576
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-pipeline
```

[M4 Wago word pipeline samples](fingerprint-pipeline-results).

#### Rotates in the GP fingerprint

The fingerprint fixture also combines an XXH64-style word mixer with
a saturating image preview or PCM mix. The transform recognizes two
complementary vector shifts on the same lane value and emits a single
`i64.rotl` for each GP word. The sibling preview or mix remains SIMD.

On M4 Max at 1 MiB, Wago measured **10,675 MiB/s** for the preview and
**7,144 MiB/s** for the PCM mix. The rotate raised throughput by **10.5%**
and **7.5%** over the same mixed schedule with separate shifts. That was
**1.77×** and **1.25×** plain SIMD. The preview beat handwritten GP/SIMD
by 4%. PCM reached 84% of that handwritten loop. V8 stayed within
1% of the shift schedule. JavaScriptCore lost 15–18% on the PCM mix.
Only ARM64 Wago selects the rotate by default. The host ran on AC with
VM and desktop activity. [Raw samples at both sizes](rotate-results/arm64).

```sh
sh corpora/map-fanout/rotations.sh arm64 build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: GP fingerprint rotates' -- \
  env AS_SIMD_BUFFER_PHASE=0 sh corpora/map-fanout/rotations.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/map-fingerprint-rotations/results/arm64
```

Set `AS_SIMD_MAP_ROTATES=0` for separate shifts or `1` to try GP rotates
on another target.

#### Runtime gains and fingerprint rotations

ARM64 speed profiles automatically fuse independent output maps that
share inputs when one output is SIMD arithmetic and the other has
a packed integer multiply and runtime rotate chain. The preview gain
or PCM bias stays in SIMD. The fingerprint uses GP multiplies and
rotates. The fusion checks the scalar reads against the loop indices,
offsets and reduction accumulators before merging the loops.
`AS_SIMD_MAP_RUNTIME_INPUTS=0` disables the runtime input analysis.
`AS_SIMD_MAP_RUNTIME_INPUTS=1` also admits invariant scalar broadcasts
and shift counts when testing explicit map schedules.

The fixture checks exact preview samples and fingerprint words against
a scalar reference. The same source builds as native SIMD, a direct
SIMD-free polyfill, and optimized SWAR. The build compares their
outputs in owned buffers so the test spans remain valid when the
object-backed polyfill allocates.

```sh
npm run build:transform
export AS_SIMD_MAP_RUNTIME_FIXTURE=1 AS_SIMD_ROTATED_FINGERPRINT_ROOT=build/map-runtime-fingerprint
sh corpora/map-fanout/rotations.sh arm64 build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: runtime fingerprint maps' -- \
  env AS_SIMD_BUFFER_PHASE=0 sh corpora/map-fanout/rotations.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$AS_SIMD_ROTATED_FINGERPRINT_ROOT/results/arm64"
```

On M4 Max, the initial runtime-input schedule produced these rates
at 1 MiB per input stream. The plain and automatic rates are in MiB/s.

| Runtime | Preview plain | Preview automatic | PCM plain | PCM automatic |
| --- | ---: | ---: | ---: | ---: |
| V8 | 7,132 | 19,015 (2.67×) | 6,637 | 19,606 (2.95×) |
| JavaScriptCore | 8,530 | 11,641 (1.36×) | 7,649 | 20,513 (2.68×) |
| Wago | 6,296 | 9,509 (1.51×) | 6,206 | 8,126 (1.31×) |

At 64 KiB the speedups ranged from 1.35× for Wago PCM mix to 3.12×
for V8 PCM mix. The handwritten preview reached 18,632 MiB/s in a
separate JavaScriptCore pair at 1 MiB, and handwritten PCM reached
9,116 MiB/s in Wago's rotating batch. The capture ran on AC power
alongside an active VM and Docker. Rebuild revision `3e55b191` to
reproduce this initial schedule.
Extract the archive and use its `arm64` directory as the report input.
[Raw samples and host snapshot](runtime-fingerprint-arm64.tar.gz).

The scheduler now selects shared SIMD loads and a four-block GP pipeline
for the single-input preview on JavaScriptCore. Wago uses two blocks
and starts each block's first GP operations alongside its SIMD work.
For a PCM mix with two shared inputs, the SIMD subtraction provides the
seed for the GP pipeline. This screen retained V8's initial single-input schedule.

The paired screen forced each candidate schedule against the initial
runtime-input schedule, with both module orders and two input sizes.
Throughput at 1 MiB was measured on AC power with an active background
VM. Each rate is in MiB/s per input stream.

| Runtime | Kernel | Initial schedule | Selected candidate | Speedup |
| --- | --- | ---: | ---: | ---: |
| JavaScriptCore | Preview | 12,151 | 22,230 | 1.84× |
| JavaScriptCore | PCM mix | 20,917 | 20,533 | 0.98× |
| Wago | Preview | 9,474 | 10,541 | 1.11× |
| Wago | PCM mix | 8,101 | 8,487 | 1.05× |

The JavaScriptCore PCM comparison used the same four-block seeded
algorithm with a different entry threshold. Wago's handwritten PCM
loop remains ahead at 1 MiB. At 64 KiB, the selected preview candidates
gained 29% on JavaScriptCore and 10% on Wago.
[Raw paired samples and host snapshot](runtime-schedule-screen-arm64.tar.gz).

Build the initial schedule at `3e55b191` into
`build/map-runtime-fingerprint/arm64` or set
`AS_SIMD_RUNTIME_SCHEDULE_PRIOR` to that build directory. Run the
schedule screen from the current checkout.

```sh
sh corpora/map-fanout/screen-runtime-schedules.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 mixed map schedule comparisons' -- \
  sh corpora/map-fanout/screen-runtime-schedules.sh measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
```

#### Four-block scheduling for ARM64 V8

The ARM64 V8 speed profile now batches four blocks when a single
input feeds both an FP32 multiply map and a packed integer multiply
and runtime rotate chain. It shares SIMD loads across the outputs
and loads the next block before the current block's SIMD store.
The emitted Wasm groups the GP arithmetic after the SIMD stores
in each batch. The throughput measurements do not establish
same-cycle issue. The original loops handle overlaps and spans
that could trap.

The two-block experiment lost 22–35% on V8 and JavaScriptCore.
The four-block experiment improved V8 preview at both sizes, with
smaller changes elsewhere. The default selects it for the preview
pattern on V8. The JavaScriptCore and Wago default modules matched
their control modules byte for byte.

The confirmation ran on an M4 Max on AC power with a background VM
and Docker. Rates are MiB/s per input stream. The JS columns with
different comparators come from separate forward/reverse pairs.
Wago used the same four-module rotation for all comparators.

| Runtime | Preview size | Prior automatic → current | Plain SIMD → current | Handwritten → current |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 19,834 → 22,937 (1.16×) | 6,610 → 22,015 (3.33×) | 17,078 → 22,901 (1.34×) |
| V8 | 1 MiB | 20,865 → 22,505 (1.08×) | 6,771 → 22,214 (3.28×) | 17,317 → 22,204 (1.28×) |
| JavaScriptCore | 1 MiB | 23,103 → 22,796 (0.99×) | 8,640 → 22,461 (2.60×) | 20,625 → 22,376 (1.08×) |
| Wago | 1 MiB | 10,863 → 10,853 (1.00×) | 6,499 → 10,853 (1.67×) | 9,196 → 10,853 (1.18×) |

The fixture compares each module against stock SIMD, including
overlapping buffers and partial writes before traps. The report checks
the input and module hashes. Set the schedule to `2` or `4` to
reproduce the forced-width experiments, or `default` to build and
measure the shipping policy against the prior automatic policy.
The archive includes all three runs.
[Raw samples, summaries and host snapshots](runtime-stagger-arm64.tar.gz).

```sh
npm run build:transform
export AS_SIMD_MAP_RUNTIME_FIXTURE=1 AS_SIMD_MAP_RUNTIME_STAGGER=default
export AS_SIMD_ROTATED_FINGERPRINT_ROOT=build/map-runtime-stagger-default AS_SIMD_BUFFER_PHASE=0
sh corpora/map-fanout/rotations.sh arm64 build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: mixed-output schedule' -- \
  sh corpora/map-fanout/rotations.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$AS_SIMD_ROTATED_FINGERPRINT_ROOT/results/arm64"
```

#### SIMD input arithmetic before GP extraction

ARM64 V8 and JavaScriptCore now keep the PCM fingerprint's input
subtraction in SIMD. The subtraction uses the same vectors as the PCM
mix. The optimizer extracts two 64-bit lane results and issues the
independent GP hash chains across four blocks. The preview still uses
its previously qualified schedule.

| Runtime | PCM mix, plain SIMD → default at 1 MiB | Speedup vs previous default | Speedup vs handwritten word loads |
| --- | ---: | ---: | ---: |
| V8 | 7,859 → 16,318 MiB/s (2.08×) | 1.20× | 1.38× |
| JavaScriptCore | 8,533 → 16,369 MiB/s (1.92×) | 1.13× | 1.36× |

Each speedup comes from its own paired run. Rebuild the finalizer suite
at `9d91a25f` for `previous.wasm` and use the same previous-default
procedure documented above. Build with
`AS_SIMD_FINGERPRINT_SUITE=pipeline` and measure with
`--fingerprint-pipeline` on V8 or JavaScriptCore to compare the SIMD
subtraction and its load schedule against GP subtraction with the same
byte offset and pipeline width.

At 1 MiB that comparison improved the PCM mix by 21% on V8 and 24% on
JavaScriptCore. The M4 ran on AC power with background VM activity.
[Default-build samples](fingerprint-vector-default-results),
[pipeline comparison samples](fingerprint-vector-pipeline-results).

#### Interleaving the PCM vector and fingerprint stores

The four-block PCM loop shares two SIMD input streams. The automatic
schedule writes the four mix vectors together and then publishes the
corresponding GP hash words. The store-order experiment anchors GP
work with its stores, so the order survives Binaryen cleanup. It
compares placing a hash store on either side of each mix store,
publishing the mix before both hashes, using advancing pointers with
that order, and loading the full group before any stores.

At 1 MiB on the M4 Max, these rates are MiB/s per input stream.
Parentheses give the ratio to the existing automatic scheduler in
each comparison.

| Order | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Hash, mix, hash | 9,294 (0.47×) | 9,884 (0.48×) | 8,713 (1.01×) |
| Mix, both hashes | 9,638 (0.46×) | 9,853 (0.47×) | 8,698 (1.01×) |
| Mix, both hashes, advancing pointers | 9,699 (0.47×) | 9,891 (0.46×) | 8,191 (0.97×) |
| Preload all inputs, then mix and hashes per block | 9,506 (0.45×) | 9,871 (0.47×) | 8,728 (1.00×) |

All three runtimes retain their existing defaults. Wago's handwritten
loop was 8–9% ahead of that default at 1 MiB across the four captures.
The V8 TurboFan listings for the existing and preloaded versions
have the same static instruction counts but differ in ordering.
The timings do not identify the cause or measure same-cycle issue.
The runs used AC power with a background VM. All variants passed
stock-output, overlap, and trap checks.
[Raw samples, verified summaries, host snapshots, and TurboFan listings](runtime-store-order-arm64.tar.gz).

```sh
npm run build:transform
export AS_SIMD_MAP_RUNTIME_FIXTURE=1 AS_SIMD_BUFFER_PHASE=0
for schedule in stores stores-first stores-cursors stores-preload; do
  export AS_SIMD_MAP_RUNTIME_STAGGER="$schedule" AS_SIMD_ROTATED_FINGERPRINT_ROOT="build/map-runtime-$schedule"
  sh corpora/map-fanout/rotations.sh arm64 build
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: PCM store ordering' -- sh -eu -c '
  for schedule in stores stores-first stores-cursors stores-preload; do
    export AS_SIMD_MAP_RUNTIME_STAGGER="$schedule" AS_SIMD_ROTATED_FINGERPRINT_ROOT="build/map-runtime-$schedule"
    sh corpora/map-fanout/rotations.sh arm64 measure build/twitter.min.json "$1"
    node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$AS_SIMD_ROTATED_FINGERPRINT_ROOT/results/arm64"
  done
' sh "$WAGO_STREAM_RUNNER"
```

#### Floating-point preview with GP fingerprints

`float-fingerprint.ts` mixes two streams of packed converter readings and
applies a cubic soft clip. It also fingerprints the original packed
readings with a 64-bit finalizer. The plain AssemblyScript implementation
uses separate SIMD loops. The direct polyfill compiles the same source
with Wasm SIMD and the transform's optimizations disabled. The handwritten
baseline shares vector loads and uses one GP chain per 64-bit lane.

The `words-pipeline-shared` experiment loads each source once and starts
the independent GP chains across four blocks before the floating-point
stage. The `words-pipeline-shared-first` control moves the same
floating-point stage ahead of the GP chains. The WAT check counts the
eight full-width loads and verifies both kinds of arithmetic in the
grouped loop. The output check covers exact float rounding, unaligned
spans, overlaps, tails, and partial writes on traps.

At 64 KiB on the M4 Max, the existing default shares the loads and
XORs the two sources in SIMD before extracting the GP inputs. The
`pipeline-shared` experiment instead extracts both source lanes and
performs that XOR in GP registers. Values are MiB/s. Each comparison
uses its own forward and reverse runs.

| Runtime | Plain SIMD → default | Plain SIMD → pipeline-shared | Handwritten → pipeline-shared | Direct polyfill |
| --- | ---: | ---: | ---: | ---: |
| V8 | 5,362 → 15,314 (2.86×) | 5,363 → 13,379 (2.49×) | 9,076 → 13,439 (1.48×) | 15 |
| JavaScriptCore | 7,321 → 15,483 (2.11×) | 7,437 → 14,027 (1.89×) | 13,906 → 14,092 (1.01×) | 18 |
| Wago | 5,308 → 7,976 (1.50×) | 5,308 → 7,364 (1.39×) | 6,085 → 7,364 (1.21×) | 13 |

Moving the GP work ahead of the SIMD work changed throughput by about
1% in these paired runs. The M4 was on AC power with concurrent VM and
compiler activity. The V8 and JavaScriptCore defaults use eight lane
extractions per four blocks. The shared-input experiment uses sixteen.
Wago's default issues separate GP loads and finishes 8% ahead of the
shared-input experiment at 64 KiB. The new schedules stay opt-in.
[M4 samples](float-fingerprint-results).

At 64 KiB on Ryzen, the earlier native defaults reached 5,282 MiB/s on V8,
6,302 MiB/s on JavaScriptCore, and 4,777 MiB/s on Wago. They reached
1.67×, 1.50×, and 1.03× their paired plain-SIMD baselines. Sharing
the loads and extracting the SIMD-computed seed reached 7,019 MiB/s
on V8 and 7,316 MiB/s on JavaScriptCore in the schedule sweep.
Wago peaked at 5,902 MiB/s with the indexed GP chain.
[Ryzen samples](float-fingerprint-results/x64).

The x64 profiles now select those schedules automatically for adjacent
maps that share two input streams and compute a SIMD seed for a
multi-stage 64-bit word chain. V8 and JavaScriptCore share the SIMD
loads and extract the seed. Wago issues indexed GP loads and
pipelines the word chains. Set `AS_SIMD_MAP_WORD_PIPELINE=0` to restore
the earlier x64 selection. The sweep labels the earlier profile
`default.wasm`. It builds the current profile as `auto.wasm` and checks
that it matches the measured schedule byte for byte.

```sh
arch=arm64
npm run build:transform
sh corpora/map-fanout/build-float-fingerprint.sh "$arch-v8" "$arch-jsc" "$arch-wago"
out=build/map-fanout/float-fingerprint/results-$arch
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: float and GP $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --fingerprint-float 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-float
```

Pass `corpora/map-fanout/float-fingerprint-results` as the report directory
to verify the archived samples against a matching build.

Install `wasm-tools` to check the SIMD-free binary. Set `WAGO_STREAM_RUNNER`
to the [pinned Wago stream runner](../stream-order/README.md#reproduce).
The preview workload treats the deterministic input as packed readings.

The packed-output corpus also covers FP32-to-PCM16 and FP32-to-byte
quantization followed by a fingerprint of the narrowed values.
[Packed fingerprint results and reproduction](packed-fingerprint.md).
The same input-stride analysis also forwards packed output into PCM
and luma meters. [Metering results and reproduction](packed-meter.md).
The combined workload forwards the packed samples to both a fingerprint
and a meter. [Combined monitoring results and reproduction](packed-monitor.md).

#### Packing the SIMD-free preview

Named 64-bit constants can now feed splats in a portable helper. The
helper uses the constant from its own scope even if the caller uses
the same name for a local. The word optimizer also recognizes inferred
`usize` cursors with constant left shifts in separate loop bodies. With
both changes, the preview and fingerprint loops have no allocator
calls in the emitted Wasm. The original source still uses `f32x4` and
`i64x2` instructions. In SIMD-free `-O3` builds, eligible helpers also
lower automatically in files using floating-point SIMD arithmetic.
Use `AS_SIMD_WORD_HELPERS=0` to isolate the previous default.

| M4 Max at 64 KiB, MiB/s | Direct polyfill | Matched control → Packed words | Handwritten scalar → Automatic |
| --- | ---: | ---: | ---: |
| V8 | 15 | 15 → 1,445 (95×) | 5,052 → 1,343 |
| JavaScriptCore | 18 | 18 → 1,569 (85×) | 6,037 → 1,533 |
| Wago | 13 | 13 → 942 (72×) | 3,463 → 834 |

The matched control disables vector helper lowering. In a separate
V8 pair, named splats alone raised the prior packed build from 40 to
87 MiB/s. Inferring separate loop cursors then raised it from 88 to
1,434 MiB/s on V8 and from 106 to 1,567 MiB/s on JavaScriptCore.
The explicit packed profile also enables scratch localization. In a
direct paired run before ARM64 V8 enabled scratch localization by default,
the automatic profile reached 0.69× the explicit profile on V8 and 0.99×
on JavaScriptCore. Scratch localization raised the automatic V8 build
from 1,005 to 1,432 MiB/s (1.43×) in one pair and from 880 to
1,257 MiB/s (1.43×) in a separate confirmation. The latest V8 default
matched the measured localized module byte for byte and ran within 1%
of the explicit packed profile. The more aggressive private scratch
experiment reached 1,508 MiB/s from 999 MiB/s in its own pair.
[Packed fallback samples](float-fallback-results),
[isolated change samples](float-fallback-attribution).

```sh
npm run build:transform
arch=arm64
out=build/map-fanout/float-fingerprint/results-fallback-$arch
for engine in v8 jsc wago; do
  sh corpora/map-fanout/build-float-fallback.sh "$arch" "$engine"
  python3 ~/benchmark-lock.py --wait --owner "as-simd: packed float fallback $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json "$out" --fingerprint-fallback 65536
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-fallback
```

Use the same input and `corpora/map-fanout/float-fallback-results` as
the report directory to check the archived samples. The isolated
comparisons use `words.wasm` from `d665a0e6`, `399b7a85`, and `31e2f9b7`,
with an 8 MiB round and two outputs in `corpora/applications/run.mjs`.
The scratch study used `b7b0fc24` with `AS_SIMD_WORD_SCRATCH=1` and
`AS_SIMD_WORD_SCRATCH=private`. Set `AS_SIMD_WORD_SCRATCH=0` on the current
build to reproduce the unlocalized V8 module.

#### Retaining floating-point lanes

SIMD-free builds previously packed every intermediate float result back into
two integer words. The optimizer now keeps dependent arithmetic in scalar
`f32` or `f64` locals and packs the final value. It materializes the words for
integer consumers and publishes scratch before a possible trap. In the M4
V8 module, conversions from integer bits to f32 fell from 36 to 8 and
conversions back fell from 32 to 4 in the exported kernel.

Rates are MiB/s across the complete preview and fingerprint workload at
64 KiB on M4 Max. V8 and JavaScriptCore use separate paired runs for
the native and handwritten comparisons.

| Runtime | Previous automatic fallback → Scalar lanes | Native SIMD | Handwritten scalar |
| --- | ---: | ---: | ---: |
| V8 | 1,421 → 3,610 (2.54×) | 5,345 | 5,361 |
| JavaScriptCore | 1,551 → 4,374 (2.82×) | 7,408 | 6,083 |
| Wago | 863 → 2,554 (2.96×) | 5,349 | 3,510 |

The gains held at 1 MiB at 2.53×, 2.80×, and 2.97×, respectively. The
M4 was on AC power with background VM activity. The automatic builds
matched the measured modules byte for byte.
[Raw samples](float-lanes-results).

At 64 KiB on Ryzen, retaining scalar lanes took the previous scalar
profile from 836 to 1,831 MiB/s on V8, 986 to 2,664 MiB/s on
JavaScriptCore, and 654 to 1,727 MiB/s on Wago.
[Ryzen samples](float-lanes-results/x64).

```sh
npm run build:transform
node transform/__tests__/float-lanes.test.mjs
arch=arm64
out=build/map-fanout/float-fingerprint/float-lanes/results-$arch
for engine in v8 jsc wago; do
  sh corpora/map-fanout/build-float-fallback.sh "$arch" "$engine" lanes
  python3 ~/benchmark-lock.py --wait --owner "as-simd: scalar float lanes $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json \
    "$out" --fingerprint-lanes 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-lanes
```

Set `AS_SIMD_WORD_FLOAT_LANES=0` to restore packed intermediates. The
builder labels that control `auto.wasm` and the current default
`lanes.wasm`. Pass `corpora/map-fanout/float-lanes-results` as the report
directory to replay the archive against those builds.

#### Sharing loads between SIMD-free maps

The ARM64 engine profiles can also join two counted output loops in a
source that uses floating-point vector arithmetic. The fused loop
preloads each common input once. It runs only after the compiler's
generated guard checks every span and rejects overlap involving an
output. The original loops handle overlapping buffers and potentially
trapping spans in their original order. Shared-memory builds use
separate loops.

The SIMD-free pass can also join up to four adjacent maps and keep both
words of a produced vector in locals for later maps in the group. It
still writes every output buffer. For longer groups and dependent
maps, it loads each external input at first use and reuses it if a
later map reads it again. The four-map correctness fixture goes from
twelve to four 64-bit loads per block. It also checks scratch state,
overlapping spans, and writes before traps.

The ARM64 profiles also apply this schedule to integer-only maps with
operations such as saturating updates, lane extrema, and comparisons.
The integer fixture uses inferred offset locals and puts the offset on
either side of the pointer addition. Its four-pass loop drops from ten
64-bit loads per block to four.

The two-map fingerprint fixture below was measured at 64 KiB on M4 Max.
Rates are MiB/s. The JavaScript engines use separate paired runs for the
comparison with handwritten scalar code.

| Runtime | Separate loops → Fused | Handwritten scalar → Fused |
| --- | ---: | ---: |
| V8 | 3,702 → 5,660 (1.53×) | 5,341 → 5,596 (1.05×) |
| JavaScriptCore | 4,184 → 5,693 (1.36×) | 6,150 → 6,103 (0.99×) |
| Wago | 2,524 → 2,676 (1.06×) | 3,485 → 2,676 (0.77×) |

At 1 MiB, the fused loop reached 1.54× the separate loops on V8, 1.37×
on JavaScriptCore, and 1.03× on Wago. The Wasm hot loop uses four
64-bit input loads per block for both results. The rebuilt ARM64
defaults match the measured modules byte for byte.
[Raw samples](float-fused-results).

At 64 KiB on Ryzen, enabling fusion explicitly took the separate
scalar loops from 1,839 to 1,947 MiB/s on V8, 2,712 to 2,947 MiB/s
on JavaScriptCore, and 1,735 to 1,882 MiB/s on Wago. For comparison,
native SIMD measured 3,110, 4,263, and 4,608 MiB/s.
[Ryzen samples](float-fused-results/x64).

```sh
npm run build:transform
node transform/__tests__/word-map-fusion.test.mjs
arch=arm64
out=build/map-fanout/float-fingerprint/float-fused/results-$arch
for engine in v8 jsc wago; do
  sh corpora/map-fanout/build-float-fallback.sh "$arch" "$engine" fused
  python3 ~/benchmark-lock.py --wait --owner "as-simd: fused scalar maps $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json \
    "$out" --fingerprint-fused 4096 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-fused
```

Use `AS_SIMD_WORD_MAP_FUSION=0` to build the separate loops. The builder
labels that control `lanes.wasm` and the fused variant `fused.wasm`.
On x64 the builder enables fusion explicitly for the fused variant.
Pass `corpora/map-fanout/float-fused-results` as the report directory to
verify the archived ARM64 samples against a matching build.
For the Ryzen samples, build with `arch=x64` and use the `x64`
subdirectory of each archive. The reporter accepts the same mode as
the ARM64 readout.

#### Localizing scratch in fused maps

The ARM64 Wago profile now keeps overwritten scratch values in locals
when it fuses word maps. A final write stays visible across a call or
trap. The localization pass distinguishes unary and binary opcodes,
so a trapping float-to-integer conversion remains a barrier.

At 64 KiB on M4 Max, Wago rose from **2,622 to 3,829 MiB/s** with
floating-point scratch localization. The handwritten scalar loop
reached **3,453 MiB/s** in that run. At 1 MiB, the corresponding rates
were **2,660**, **3,915**, and **3,511 MiB/s**. That is 1.46–1.47× the
previous fused profile and 1.11–1.12× handwritten scalar.
Native SIMD reached **5,231 MiB/s** at 64 KiB and **5,430 MiB/s** at 1 MiB.

The measured module has two scratch global writes in the complete
exported function, down from 82. Whole-module scratch privatization
reached 3,914 MiB/s at 64 KiB on the same workload. That profile stays
opt-in. JavaScriptCore gained about 3% from localizing scratch and V8
stayed within 2% of its existing profile. [Raw samples](float-scratch-results).

```sh
npm run build:transform
arch=arm64
out=build/map-fanout/float-fingerprint/float-scratch/results-$arch
for engine in v8 jsc wago; do
  sh corpora/map-fanout/build-float-fallback.sh "$arch" "$engine" scratch
  python3 ~/benchmark-lock.py --wait --owner "as-simd: fused map scratch $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json \
    "$out" --fingerprint-scratch 4096 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-scratch
```

Pass `corpora/map-fanout/float-scratch-results` as the report directory
to verify the archived samples. For ARM64 Wago, `fp.wasm` is the current
default and `fused.wasm` is the fused control built with
`AS_SIMD_WORD_SCRATCH=0`. To reproduce the earlier fused-map archive,
use `fused.wasm` from the `fused` build mode, which preserves the same
control.

#### Three-channel preview and fingerprint

The three-channel fixture mixes packed converter readings, soft-clips
the preview and computes a 64-bit fingerprint from the original readings.
The source uses two ordinary SIMD loops. The transform can combine maps
with up to four vector loads per result. When the integer seed covers
every source, the mixed schedule can compute that seed in SIMD from the
same loads as the preview, then extract two words for the GP hash chains.
The three-channel fixture uses twelve vector loads and eight lane
extractions per four blocks in this schedule.

The shared-load schedule can also keep a partial seed in SIMD. For
example, an XOR of two preview sources can seed a GP multiply before
a third source feeds the hash. When that third source is already
loaded by the preview, the chain extracts its words from the shared
vector. The focused tests cover partial seeds with shared and
independent inputs.

The Ryzen V8 and JavaScriptCore profiles also select the shared SIMD
seed for three inputs. The Ryzen Wago profile selects the indexed GP
loop. At 64 KiB, the measured schedules reached 5,593 MiB/s on V8,
5,937 MiB/s on JavaScriptCore, and 4,579 MiB/s on Wago against plain
SIMD at 2,590, 3,920, and 3,790 MiB/s respectively. On JavaScriptCore
the selected schedule also reached 1.44× the previous default in a
direct pair. The x64 build uses `default.wasm` for the archived control
profile and `auto.wasm` for the current selection.
[Ryzen samples](three-channel-results/x64).

At 64 KiB, the automatic ARM64 profiles measured the following on M4
Max. The rates are in MiB/s. V8 and JavaScriptCore compare against
handwritten in a separate pair.

| Runtime | Plain SIMD | Automatic | Speedup | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,581 | 11,659 | 2.55× | 1.56× |
| JavaScriptCore | 5,608 | 10,404 | 1.86× | 1.00× |
| Wago | 4,631 | 6,736 | 1.45× | 1.27× |

At 1 MiB the same comparisons against plain SIMD measured 1.28×, 1.33×,
and 1.32×. Wago's separate word-load schedule reached 6,547 MiB/s at
64 KiB and 1,545 MiB/s at 1 MiB. The host ran on AC power with an active
VM. [Raw samples and host snapshots](three-channel-results).

```sh
npm run build:transform
arch=arm64
sh corpora/map-fanout/build-three-channel.sh "$arch-v8" "$arch-jsc" "$arch-wago"
out=build/map-fanout/three-channel/results-$arch
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: three-channel fingerprint $engine" -- \
    sh corpora/map-fanout/measure.sh "$arch" "$engine" build/twitter.min.json \
    "$out" --fingerprint-three-channel 65536 1048576
done
node corpora/map-fanout/report.mjs build/twitter.min.json "$out" --fingerprint-three-channel
```

Pass `corpora/map-fanout/three-channel-results` as the report directory
to verify the ARM64 archive. Use `arch=x64` and the `x64` subdirectory
for the Ryzen archive. The build checks ordinary SIMD against the
handwritten loop and the transform variants. It covers unaligned inputs,
aliased outputs, tails, and memory traps after earlier writes. The
benchmark reports MiB/s per input stream. Set `WAGO_STREAM_RUNNER` to the
pinned stream runner before measuring Wago.

#### Masked fingerprints

Set `AS_SIMD_FINGERPRINT_MASKED=1` to use the third input as a per-bit
mask selecting between the first two channels before fingerprinting.
The preview still uses all three channels. For a mixed schedule with
shared vector loads, the optimizer keeps the select in SIMD and hands
the two selected words to independent GP hash chains. The indexed
schedule can instead lower each select to three GP Boolean operations.
It evaluates each operand once and preserves the original order.

The fixture checks the hash against an independent integer reference.
The shared-vector build checks that a four-vector group has twelve
SIMD loads, four selects, eight lane extracts, and GP multiplications.
The basic fan-out fixture also checks the all-GP select in the same
loop as a SIMD saturated mix.

```sh
export AS_SIMD_FINGERPRINT_MASKED=1
export AS_SIMD_FINGERPRINT_MODULES=build/map-fanout/masked-three-channel
sh corpora/map-fanout/build-three-channel.sh arm64-v8 arm64-jsc arm64-wago
```

Use the three-channel capture and report commands above with these
environment variables set.

On M4 Max, the default profile used the shared SIMD select and GP
hash chains. Rates are MiB/s per input stream. Ratios against plain
and handwritten code each use their own paired medians.

| Runtime | Input | Plain SIMD | as-simd | vs plain | vs handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 4,695 | 12,337 | 2.63× | 1.60× |
| V8 | 1 MiB | 1,213 | 1,738 | 1.43× | 1.17× |
| JavaScriptCore | 64 KiB | 6,535 | 12,447 | 1.90× | 1.00× |
| JavaScriptCore | 1 MiB | 1,515 | 2,143 | 1.41× | 1.12× |
| Wago | 64 KiB | 4,815 | 6,628 | 1.38× | 1.25× |
| Wago | 1 MiB | 1,194 | 1,535 | 1.29× | 1.05× |

At 64 KiB the shared loads and SIMD select also improved throughput
over separately loading the GP words and computing the select on the
GP side by 23% on V8 and 21% on JavaScriptCore. The host was on AC power
with an active background VM and Spotlight indexing. Wago measured its
six profiles in one rotating batch.
[Paired samples](masked-three-channel-results).
