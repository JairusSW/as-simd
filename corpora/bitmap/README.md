# Bitmap and parity kernels

The bitmap corpus includes bitwise difference, in-place three-input XOR,
and conditional bit selection. Its [plain SIMD](index.ts) and
[handwritten SWAR](hand.ts) variants share the original operations.
[Earlier SIMD-free measurements](../README.md).

## RAID parity scheduling

Each iteration reads two source vectors and the existing destination before
writing the XOR of the three. The handwritten experiment compares four
sequential SIMD outputs, four SIMD outputs computed before the stores,
two SIMD outputs interleaved with two GP outputs, and four GP outputs.
It also compares the existing transform's eight-vector and relative-pointer
options. The memory guard checks all three spans and keeps the original
loop for forward overlap or potential traps.

The rates below are MiB/s of input at 1 MiB on the Ryzen 7 7800X3D. Each
arrow uses its own comparison against the current transform. Each rate
combines the medians from both module orders.

| Runtime | Current → handwritten grouped SIMD | Current → mixed SIMD/GP | Current → handwritten GP |
| --- | ---: | ---: | ---: |
| V8 | 31,924 → 33,430 | 32,197 → 20,436 | 31,092 → 14,645 |
| JavaScriptCore | 33,979 → 36,739 | 33,545 → 26,653 | 33,729 → 20,260 |
| Wago | 20,600 → 22,426 | 20,600 → 17,846 | 20,600 → 13,724 |

Other desktop and network-service activity was visible on Hub. The mixed
version does the same XOR with more loads and stores, using 64-bit accesses
on the GP blocks. Four queued SIMD results let the engine schedule more
loads ahead of stores. [V8 raw timings](../results/hub-bitmap-schedule-node-group-forward-1048576.jsonl),
[JavaScriptCore raw timings](../results/hub-bitmap-schedule-bun-group-forward-1048576.jsonl),
[Wago raw timings](../results/hub-bitmap-schedule-wago-forward-1048576.jsonl).

### Automatic schedule in the full cohort

The x64 V8 and JavaScriptCore profiles now use four grouped stores for closed
bitwise expressions over three vector loads, starting at 4 KiB. The transform
checks bounds and write-to-read overlap once, counts four-vector groups,
then resumes the ordinary loop with the remaining zero to three vectors.
The build checks aliased and unaligned buffers, writes before traps,
the 4 KiB cutoff, and live cursor and count values.

| Ryzen engine, 1 MiB | Plain SIMD → automatic | Previous transform → automatic |
| --- | ---: | ---: |
| V8 | 31,686 → 35,299 | 33,174 → 35,522 |
| JavaScriptCore | 25,610 → 35,096 | 33,881 → 36,101 |
| Wago, opt-in | 17,383 → 21,411 | 22,385 → 21,411 |

V8 and JavaScriptCore gained about 7% over the previous transform. Across all
24 programs at 1 MiB, the geometric mean versus the previous transform was
0.995× on V8 and 0.999× on JavaScriptCore. Wago lost 4–6% on this kernel with the
automatic schedule and still uses its previous schedule by default. Use
`AS_SIMD_GROUPED_STORES=0` for the previous codegen, or
`AS_SIMD_GROUPED_STORES=bitwise` to test the new schedule on other profiles.
[V8 samples](../results/hub-bitmap-grouped-node-control-forward-1048576.jsonl),
[JavaScriptCore samples](../results/hub-bitmap-grouped-bun-control-forward-1048576.jsonl),
[Wago samples](../results/hub-bitmap-grouped-wago-forward-1048576.jsonl).

### Automatic mixed GP and SIMD groups

The experimental schedule uses SIMD for every other vector and two native
64-bit words for the intervening vector. It computes all results in a
group before storing them and checks the same spans and dependencies as
the grouped SIMD schedule. The GP-only experiment uses two words for
every vector. Both start at 4 KiB.

These are 1 MiB rates in MiB/s on Ryzen. Plain SIMD and handwritten SWAR
each ran against the existing SIMD transform. The mixed column shows the
fastest measured mixed width for each row and its matched control.

| Runtime and kernel | Plain SIMD | Handwritten SWAR | Existing SIMD transform → mixed |
| --- | ---: | ---: | ---: |
| V8 bitmap difference | 32,340 | 18,943 | 34,286 → 27,430 |
| V8 RAID parity | 31,196 | 13,814 | 34,497 → 20,241 |
| JavaScriptCore bitmap difference | 26,337 | 19,448 | 34,495 → 30,090 |
| JavaScriptCore RAID parity | 25,687 | 17,831 | 34,951 → 25,638 |
| Wago bitmap difference | 18,183 | 13,752 | 27,674 → 19,284 |
| Wago RAID parity | 16,833 | 13,089 | 21,740 → 16,900 |

The mixed schedules also lost to the existing SIMD transform at 64 KiB.
Replacing a vector with two words doubles that block's Wasm memory operations
and increases the number of results live until the stores. The default
profile keeps SIMD. On ARM64 Wago, the GP-only schedule limits the group
to four vectors to avoid exhausting the compiler's GP registers.
[V8 samples](../results/x64-bitwise-groups-node-mixed4-forward-1048576.jsonl),
[JavaScriptCore samples](../results/x64-bitwise-groups-bun-mixed4-forward-1048576.jsonl),
[Wago samples](../results/x64-bitwise-groups-wago-forward-1048576.jsonl).

### Descending SIMD loads for two-input bitwise loops

The native load-order sweep ran two-, four-, and eight-vector groups on
both hosts. On Ryzen the best bitmap-difference schedules used eight
vectors for JavaScriptCore and four for Wago, with descending offsets.
The fastest RAID parity schedules stayed within 4% of the existing
profile on those two engines at 1 MiB.

Set `AS_SIMD_BITWISE_LOADS=1` to let the x64 JavaScriptCore and Wago profiles
select the two-input bitwise schedules when their memory spans are known
to be safe. The grouped loop starts at 64 KiB. The matcher handles AND,
OR, XOR and AND-NOT over two loads with distinct cursor locals. Three-input
parity and conditional selection use the regular compiler pipeline.
The build also checks the complete 24-program cohort for both targeted
profiles. Comparing exported function bodies in each cohort shows that
only bitmap difference changes.

| Ryzen bitmap difference | 64 KiB, prior → selective | 1 MiB, prior → selective |
| --- | ---: | ---: |
| JavaScriptCore | 39,556 → 44,279 | 34,610 → 39,264 |
| Wago | 26,790 → 27,698 | 27,158 → 27,586 |

Rates are MiB/s of input. Below the cutoff, at 32 KiB, JavaScriptCore
was 2.6% slower and Wago was 1.1% faster versus the matched control.
The profile stays opt-in. V8 compiled to identical Wasm with the rule
enabled and disabled.
[Ryzen native timings](../results/x64-native-bitwise-wago-forward-1048576.jsonl),
[Selective JavaScriptCore timings](../results/x64-bitwise-preset-bun-auto-forward-1048576.jsonl),
[Selective Wago timings](../results/x64-bitwise-preset-wago-forward-1048576.jsonl),
[M4 native timings](../results/arm64-native-bitwise-wago-forward-1048576.jsonl),
[M4 mixed timings](../results/arm64-bitwise-groups-wago-forward-1048576.jsonl).

### End-relative SIMD tiles on ARM64 Wago

The ARM64 Wago profile applies four-vector tiles from 64 to 128 KiB to
contiguous two-input maps for AND-NOT, signed saturating 16-bit add,
16-bit subtract, and unsigned rounded byte average. Each tile loads two
pairs in descending order within each input, holds one pair while
storing the previous pair, and uses one end-relative induction variable
with fixed memory offsets. Full-span and overlap checks preserve ordered
behavior on trapping or forward-overlapping inputs. The existing loop
handles the tail and calls outside the size range.

At 64 KiB on M4 Max, the full 24-program Wago run gave these rates in
MiB/s of input. The control used the same build with the tile schedule
disabled. Each rate combines nine-sample medians from both orders.

| Kernel | Plain SIMD | Handwritten SIMD | Previous transform | Automatic tiles |
| --- | ---: | ---: | ---: | ---: |
| PCM mix | 19,545 | 23,389 | 30,804 | 32,213 |
| PCM residual | 21,695 | 26,354 | 33,702 | 35,632 |
| Luma blend | 21,679 | 26,358 | 34,161 | 35,974 |
| Bitmap difference | 21,346 | 25,396 | 33,141 | 34,899 |

The four kernels improved in both orders at 64 KiB. The 24-program
geometric mean relative to the control was 1.007× at 64 KiB, 0.998× at
128 KiB, and 0.999× at 1 MiB. The four functions above were the only
changed Wasm function bodies. The bitmap-only runs showed losses for
eight-vector tiles and for V8 at 64 KiB. JavaScriptCore's four-vector
results stayed within 5% of its control.
[Raw samples](results/arm64-end-tiles.tar.gz).

```sh
npm run build:transform
out=build/bitwise-end-tiles/wago-build
sh corpora/json-as/digit-runs/build-wago.sh "$out" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: end-relative tiles' -- \
  sh corpora/bitmap/end-tiles-cohort.sh build/twitter.min.json "$out/wago"
```

Set `AS_SIMD_BITWISE_END_TILES=0` to use the control schedule.

### Sparse in-place updates

The sparse schedules load and combine the update operands for four or
eight vectors, then test the group for a nonzero delta. A zero group
leaves the destination in memory and skips its loads and stores. The
guards check the complete spans before the loop can skip any accesses.
The ordinary loop handles unsafe overlap, incomplete groups, and any
access that could trap.

The fixtures cover RAID parity, bitmap mask clearing, and bitmap mask
setting. The input generator places active deltas in deterministic
64-byte chunks. Use 0, 1, 25, or 100 for the percentage of active chunks.
`AS_SIMD_GROUPED_STORES=sparse4` and `sparse8` select the experimental
schedules.

At 1 MiB and 1% active chunks on the M4, the fastest sparse groups
measured as follows. Each entry gives input MiB/s and speedup against
the existing optimizer.

| Runtime | RAID parity | Clear mask | Set mask |
| --- | ---: | ---: | ---: |
| V8 | 46,437 (2.03×) | 82,069 (2.17×) | 79,650 (2.14×) |
| JavaScriptCore | 47,508 (1.86×) | 88,997 (1.99×) | 79,587 (1.94×) |
| Wago | 35,542 (1.37×) | 46,359 (1.27×) | 44,811 (1.24×) |

At 100% density, the eight-vector schedule measured 0.79–0.85× the
existing Wago profile at 1 MiB.
[M4 measurements by density](results/arm64-sparse).

```sh
npm run build:transform
arch=arm64
size=1048576
density=1
export AS_SIMD_BITWISE_SUITE=bitwise-sparse
sh corpora/bitmap/build-sparse.sh "$arch"
input="build/bitwise-sparse/input-$size-$density.bin"
out="build/bitwise-sparse/results-$arch/$size-$density"
node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$input" "$size" "$density"
python3 ~/benchmark-lock.py --wait --owner "as-simd: sparse bitmap updates" -- \
  sh corpora/bitmap/measure-bitwise-groups.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER" "$size"
node corpora/bitmap/report-bitwise-groups.mjs "$arch" "$input" "$out" "$size"
```

Build the current Wago stream runner for the suite. The build checks the
group and compares aliasing and trapping calls against plain SIMD.
Set `AS_SIMD_BITWISE_SUITE=bitwise-adaptive` to reproduce the sampling
variant. With `AS_SIMD_SPARSE_UPDATES=1`, it uses sparse groups when at
least three of four sampled vectors have no delta and retains the usual
schedule for other inputs.

At 1 MiB and 1% active chunks, sampling reached 1.67–2.08× the
existing optimizer on V8, 1.86–1.93× on JavaScriptCore, and
1.22–1.33× on Wago across the three workloads. The dense 1 MiB
comparisons stayed within 4.3% of the existing optimizer across those
runtimes. At the 4 KiB cutoff, the 1%-active workloads gained 17–59%
on V8, 25–30% on JavaScriptCore, and 1–7% on Wago. Dense 4 KiB inputs
stayed within 4% across all three runtimes.
[M4 sampling measurements](results/arm64-adaptive).

Set `AS_SIMD_BITWISE_SUITE=bitwise-resume` to compare the sampling
variant with `AS_SIMD_SPARSE_UPDATES=2`. The latter resumes the normal
schedule before writing the eighth consecutive nonzero group. The
input generator's optional `neutral-probes` layout clears the four
sampled vectors. Its `dense-tail` layout makes the final quarter
fully active. The build checks the handoff with live pointers and
loop counts as well as the output buffers.

In the 1 MiB M4 test with neutral probes and a dense stream, sampling
alone reached 0.80–0.87× the normal schedule on Wago. The handoff
reached 1.01–1.02×. With a dense tail, it reached 1.40–1.46× on V8,
1.56–1.58× on JavaScriptCore, and 1.15–1.25× on Wago. Some sparse
V8 mask operations ran faster with sampling alone.
[M4 handoff measurements](results/arm64-resume).

On the Ryzen 7 7800X3D at 64 KiB with 1% active chunks, the eight-vector
sparse loop reached 1.53–2.04× the existing optimizer on V8,
1.59–2.13× on JavaScriptCore, and 1.37–1.77× on Wago. The sampling
variant reached 1.43–1.99×, 1.52–1.78×, and 1.34–1.82× respectively.
Wago mask clearing reached 48,999 MiB/s with sampling.
[Ryzen fixed groups](results/x64-sparse),
[Ryzen sampling](results/x64-adaptive).

At 1 MiB with neutral probes and a dense stream, sampling alone reached
0.82–0.89× on Ryzen/Wago. The handoff recovered to 0.98–0.99× and kept
V8 and JavaScriptCore within 1.3% of the existing schedule.
[Ryzen handoff](results/x64-resume).

With a fully active final quarter and otherwise neutral input, the
handoff reached 1.22–1.35× on Ryzen/V8, 1.21–1.43× on
JavaScriptCore, and 1.30–1.57× on Wago. At 25% active chunks
throughout a 64 KiB input, the fixed four-vector group reached
1.08–1.57× across the engines and the three operations.
[Ryzen density samples](results/x64-sparse/65536-25).

### In-place bitmap updates

On ARM64, the default scheduler recognizes vector loops that clear, set,
or toggle bits when the destination aliases the bitmap. A zero mask is
the identity for these operations. The loop checks groups of four vectors
on V8 and JavaScriptCore and eight on Wago. A neutral group skips both the
bitmap load and its store. The span and overlap checks preserve traps and
preceding writes. The scheduler resumes the ordinary loop on sustained
active groups. It applies from 64 KiB and uses `AS_SIMD_SPARSE_UPDATES=0`
as its control.

At 1 MiB with 1% active mask chunks, each entry gives automatic input
MiB/s and speedup over the same optimizer with sparse scheduling disabled.
The destination starts with live bitmap data across the entire span.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Clear bits | 69,784 (1.63×) | 88,511 (1.94×) | 62,032 (1.69×) |
| Set bits | 70,659 (1.67×) | 87,613 (1.96×) | 62,712 (1.67×) |
| Toggle bits | 68,450 (1.60×) | 88,078 (1.94×) | 62,304 (1.67×) |

All nine sparse comparisons at 64 KiB improved by 1.46–1.70×. The
1 MiB dense in-place and dense in-place with four zero probes measured
0.98–1.01×. The disjoint dense measurements at 1 MiB ranged from
0.99–1.09×. The host ran on battery with an active VM, indexing, and
background correctness tests. [Raw samples, summaries, and host snapshot](results/arm64-neutral-bitmap.tar.gz).

```sh
npm run build:transform
export AS_SIMD_BITWISE_SUITE=neutral-bitmap AS_SIMD_BUFFER_PHASE=0
root=build/neutral-bitmap
sh corpora/bitmap/build-sparse.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
mkdir -p "$root/fixtures"
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
for size in 65536 1048576; do
  node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$root/fixtures/sparse-$size.bin" "$size" 1 bitmap
  node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$root/fixtures/dense-$size.bin" "$size" 100 bitmap
  node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$root/fixtures/deceptive-$size.bin" "$size" 100 bitmap-probes
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: sparse bitmap schedule' -- sh -eu -c '
  root=build/neutral-bitmap
  for layout in in-place disjoint; do
    if [ "$layout" = in-place ]; then
      export AS_SIMD_OUTPUT_ALIAS=first-input
      datasets="sparse dense deceptive"
    else
      unset AS_SIMD_OUTPUT_ALIAS
      datasets=dense
    fi
    for data in $datasets; do
      for size in 65536 1048576; do
        input="$root/fixtures/$data-$size.bin"
        output="$root/results/$layout-$data"
        sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$input" "$output" "$root/wago-build/wago" "$size"
        node corpora/bitmap/report-bitwise-groups.mjs arm64 "$input" "$output" "$size" > "$output/$size-summary.jsonl"
      done
    done
  done
'
```

To replay the archive, build the modules and regenerate the inputs above,
then point the report at the extracted `results/<layout>-<data>` folder
with `AS_SIMD_OUTPUT_ALIAS=first-input` set for in-place captures.

### Bitmap intersection

An all-ones mask leaves an intersection unchanged. The ARM64 scheduler
ANDs mask vectors together and tests the result before loading and
writing the bitmap. This accepts either exact alias because AND is
commutative. The grouped loop resumes the ordinary loop on dense masks.
The build checks both exact aliases, partial overlaps, traps after
preceding writes, and dense blocks after misleading all-ones probes.

```sh
npm run build:transform
export AS_SIMD_BITWISE_SUITE=neutral-intersection AS_SIMD_BUFFER_PHASE=0
export AS_SIMD_OUTPUT_ALIAS=first-input
root=build/neutral-intersection
sh corpora/bitmap/build-sparse.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$root/mask.bin" 1048576 1 bitmap-intersection
python3 ~/benchmark-lock.py --wait --owner 'as-simd: bitmap intersection' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$root/mask.bin" "$root/results" "$root/wago-build/wago" 1048576
node corpora/bitmap/report-bitwise-groups.mjs arm64 "$root/mask.bin" "$root/results" 1048576
```

Use `bitmap-intersection-probes` with density `100` to exercise the
dense handoff when the probes see only identity masks.

### In-place image and audio maps

The ARM64 optimizer tests whether eight vectors would change in integer
absolute-value, unsigned saturating-brightness, and byte-threshold maps.
If the buffer stays the same, the loop skips the stores. An exact
source/destination alias and a valid span are required. A few probes
select the schedule, and a run of active groups hands off to the
ordinary loop. The default threshold is 256 KiB on V8 and JavaScriptCore
and 64 KiB on Wago. Set `AS_SIMD_FIXED_POINT_MAPS=0` to isolate this change.

These are 1 MiB input rates in MiB/s, paired against the same optimizer
with the new schedule disabled. The input for each row starts in the
indicated state and stays there throughout the sample.

| Kernel and input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM magnitude, nonnegative samples | 101,543 (1.75×) | 101,941 (1.55×) | 51,719 (1.18×) |
| Brightness, saturated pixel bytes | 102,688 (1.74×) | 106,445 (1.57×) | 51,294 (1.19×) |
| Threshold, binary mask | 78,057 (1.32×) | 76,613 (1.14×) | 50,036 (1.14×) |

The first four-vector trial at 64 KiB reached only 0.68× for thresholding
on both JavaScript engines, so the final profile uses eight vectors and
leaves cache-sized JavaScript loops on their previous schedule.
Disjoint 1 MiB tests measured 0.99–1.03×. For dense in-place measurements,
the harness resets the original input before each timed call. That
single-call comparison ranged from 0.89× to 1.01×, with the lowest
result on JavaScriptCore PCM magnitude. The M4 Max ran on battery with
background activity. [Raw samples, summaries, and host snapshot](results/arm64-fixed-point-maps.tar.gz).

```sh
root=build/fixed-point-maps
npm run build:transform
AS_SIMD_BITWISE_SUITE=fixed-point-maps sh corpora/bitmap/build-sparse.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
mkdir -p "$root/fixtures"
for size in 65536 262144 1048576; do
  for input in pcm white binary dense; do
    node corpora/bitmap/fixed-point-input.mjs "$root/fixtures/$input-$size.bin" "$size" "$input"
  done
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fixed-point maps' -- \
  sh corpora/bitmap/measure-fixed-point.sh "$root/wago-build/wago"
```

To replay a capture, pass the extracted profile directory and its input
to `report-bitwise-groups.mjs` with `AS_SIMD_BITWISE_SUITE=fixed-point-maps`.
Set `AS_SIMD_OUTPUT_ALIAS=first-input` for the in-place profiles and
`AS_SIMD_FIXED_POINT_SINGLE_PASS=1` for the dense in-place profile.

### Bulk fill for uniform output prefixes

`AS_SIMD_UNIFORM_OUTPUT_PREFIX=1` tries a guarded prefix scan on
disjoint native SIMD maps. It recognizes byte thresholds, saturating
brightness, and PCM magnitude. Repeated input vectors take a scan that
compares them directly. When they vary, a second scan checks whether
the mapped bytes are still uniform. A prefix of at least 1 KiB becomes
one `memory.fill`. The scan stops at the first mixed group and the
usual loop handles the rest, including partial groups. Short, overlapping,
or potentially trapping spans use the existing schedule.

These are geometric means across the three kernels at 1 MiB on M4 Max,
relative to the prior optimized build. Phase 0 aligns the buffers to
64 bytes. Phase 1 starts each buffer one byte later. The mixed-prefix
fixture starts with one quarter white bytes, followed by dense input.

| Phase | Input | V8 | JavaScriptCore | Wago |
| --- | --- | ---: | ---: | ---: |
| 0 | Zero | 1.12× | 1.17× | 0.63× |
| 0 | White | 0.99× | 1.00× | 0.75× |
| 0 | Mixed prefix | 0.99× | 0.99× | 0.92× |
| 0 | Dense | 1.01× | 0.99× | 0.99× |
| 1 | Zero | 1.14× | 1.05× | 0.79× |
| 1 | White | 0.94× | 0.87× | 0.84× |
| 1 | Mixed prefix | 1.00× | 0.99× | 0.92× |
| 1 | Dense | 1.00× | 0.93× | 0.95× |

On aligned 1 MiB zero input, JavaScriptCore thresholding reached
70,852 MiB/s and 1.30× the previous transform. At 64 KiB, the three-kernel
averages for white input ranged from 0.66× to 0.99× across the six engine
and alignment combinations. The shortcut remains opt-in. The capture
ran on AC with background indexing, a VM, and compilation activity.
All variants agreed on overlapping and unaligned buffers, nonuniform
tails, and writes before a trap.
[Samples and per-kernel rates](results/uniform-output-prefix/arm64.tar.gz) ·
[Module and payload hashes](results/uniform-output-prefix/manifest.json).

```sh
npm run build:transform
export AS_SIMD_BITWISE_SUITE=fixed-point-maps
export AS_SIMD_BITWISE_MODULES=build/uniform-output-maps
export AS_SIMD_FIXED_POINT_OUTPUT_PREFIX=1
sh corpora/bitmap/build-sparse.sh arm64
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: uniform-output prefixes' -- \
  sh corpora/bitmap/measure-uniform-output.sh "$WAGO_STREAM_RUNNER"
```

The capture used transform revision `49bbe6d1`. With matching modules
and an extracted archive under `build/uniform-output-maps/results`,
set `AS_SIMD_UNIFORM_OUTPUT_RESUME=1` to reuse receipt groups after
the reporter has validated their hashes, sizes, and placement.

### Incremental parity updates

`parity-update.ts` applies the XOR of old and new stripes to an
existing parity buffer. Both XOR associations in the source can use
the sparse schedule. The scheduler tests the combined change and can
skip loading and writing parity for an entire group of equal stripes.
The resumable schedule hands consecutive active groups back to the
ordinary loop. Span and overlap checks preserve the original access
order when a call could trap or depend on an earlier write.
The ARM64 V8, JavaScriptCore, and Wago profiles select this schedule
automatically at 64 KiB and above. Set `AS_SIMD_SPARSE_UPDATES=0` to
isolate it.

At 64 KiB on M4 Max with 1% changed chunks, `parityUpdate` measured
the following in MiB/s per input stream.
V8 and JavaScriptCore compare against handwritten in separate pairs.

| Runtime | Plain SIMD | Automatic | Speedup | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 30,165 | 62,639 | 2.08× | 1.18× |
| JavaScriptCore | 30,797 | 72,538 | 2.36× | 1.13× |
| Wago | 17,532 | 31,908 | 1.82× | 1.04× |

At 1 MiB the same sparse comparisons reached 1.89×, 1.89×, and 1.87×
plain SIMD. For the 1 MiB input whose four samples matched and whose
remaining chunks were dense, the default stayed within 1.3% of the
previous schedule on all three engines for this implementation. With
the non-resumable schedule, Wago throughput was about 15% lower in
the initial dense-handoff experiment. The M4 was on AC with background
VM activity. [Samples and host snapshots](results/arm64-parity-update.tar.gz).

```sh
npm run build:transform
arch=arm64
size=1048576
export AS_SIMD_BITWISE_SUITE=parity-update
sh corpora/bitmap/build-sparse.sh "$arch"
input="build/parity-update/input-$size.bin"
out="build/parity-update/results-$arch"
node corpora/bitmap/sparse-input.mjs build/twitter.min.json "$input" "$size" 1 parity
python3 ~/benchmark-lock.py --wait --owner 'as-simd: incremental parity' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER" "$size"
node corpora/bitmap/report-bitwise-groups.mjs "$arch" "$input" "$out" "$size"
```

Set the density to `100` for a dense input. Use `parity-dense-tail`
with density `1` to make the final quarter dense. The two inputs contain
the same payload in unchanged regions. Use `parity-probes` with density
`100` to exercise the dense handoff when the sampled vectors match.
The archive contains directories named `<size>-1`, `<size>-100`,
`<size>-tail`, `<size>-probes`, and `<size>-payload`. Extract it and pass
the matching directory to the report. The payload case uses
`build/twitter.min.json` directly.

### Exact aliases in three-input XOR

The ARM64 profiles use bulk memory when `dst ^= a ^ b` has two
identical cursors. If the destination aliases either source, two terms
cancel and the update copies the remaining source. If the source
cursors are identical, the destination stays as it was. In both cases,
the span guard checks the three original accesses and preserves the
effect of forward overlap and traps. The code advances all live
cursors and preserves the loop count.

With the destination aliasing the first source, the M4 Max measured
these rates for `parityUpdate` in MiB/s per input stream. Each
comparison uses the same default profile with the bulk alias rule
disabled as its control.

| Engine | 64 KiB control → automatic | 1 MiB control → automatic |
| --- | ---: | ---: |
| V8 | 70,007 → 112,644 (1.61×) | 51,632 → 79,976 (1.55×) |
| JavaScriptCore | 82,564 → 113,192 (1.37×) | 54,524 → 80,063 (1.47×) |
| Wago | 33,512 → 74,884 (2.23×) | 39,850 → 57,692 (1.45×) |

Both XOR associations gained throughput in place. Disjoint calls
stayed within 2% at 64 KiB and 1 MiB. This capture used AC power
with background VM activity. [Raw samples](results/arm64-parity-alias).

```sh
npm run build:transform
export AS_SIMD_BITWISE_SUITE=parity-alias
sh corpora/bitmap/build-sparse.sh arm64
export AS_SIMD_OUTPUT_ALIAS=first-input
out=build/parity-alias/results/alias
python3 ~/benchmark-lock.py --wait --owner 'as-simd: aliased parity' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 16384 65536 1048576
node corpora/bitmap/report-bitwise-groups.mjs arm64 build/twitter.min.json "$out" 16384 65536 1048576
```

Use the current pinned Wago stream runner. Unset `AS_SIMD_OUTPUT_ALIAS`
and select a separate results directory to measure disjoint calls.
Set `AS_SIMD_BULK_ALIAS_XOR=0` to isolate the previous transform.
The rule requires Wasm bulk memory.

### In-place PCM mix and residual

The same handoff supports integer vector addition and subtraction
with zero-valued update samples. The transform can check exact
pointer equality at runtime, so ordinary three-buffer SIMD source
also works for in-place calls. For two-input addition either source
may alias the destination. Subtraction requires the left operand to
alias it. Separate buffers retain the ordinary schedule.

The audio fixtures reuse the corpus PCM mix and residual functions.
The first channel repeats the existing 16-bit tone. The second plays
a phase-shifted copy in active chunks and holds zero for the rest.

```sh
npm run build:transform
arch=arm64
size=1048576
export AS_SIMD_BITWISE_SUITE=neutral-audio
export AS_SIMD_OUTPUT_ALIAS=first-input
sh corpora/bitmap/build-sparse.sh "$arch"
node corpora/saturating-mix/packed/pcm.mjs build/neutral-audio/pcm
input="build/neutral-audio/input-$size-1.bin"
out="build/neutral-audio/results-$arch/in-place"
node corpora/bitmap/sparse-input.mjs build/neutral-audio/pcm/tone.pcm "$input" "$size" 1 audio
python3 ~/benchmark-lock.py --wait --owner "as-simd: in-place PCM" -- \
  sh corpora/bitmap/measure-bitwise-groups.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER" "$size"
node corpora/bitmap/report-bitwise-groups.mjs "$arch" "$input" "$out" "$size"
```

Unset `AS_SIMD_OUTPUT_ALIAS` for the separate-buffer comparison.

At 1 MiB with 1% active chunks, the in-place schedules reached
1.61–1.63× the existing optimizer on V8, 1.95–1.96× on JavaScriptCore,
and 1.67× on Wago. Dense and separate-buffer results at the same size
stayed within 2%. [M4 PCM timing results](results/arm64-audio).

The ARM64 V8, JavaScriptCore and Wago profiles select this schedule for
signed 16-bit saturating addition and wrapping subtraction at 64 KiB
and above. The generated PCM loops match the measured experiment with
the entry cutoff raised from 4 KiB to 64 KiB.

The default reached 67,364–67,977 MiB/s on V8 (1.63–1.64×),
84,848–86,247 MiB/s on JavaScriptCore (1.92–1.95×), and
59,521–59,949 MiB/s on Wago (1.67×) at 1 MiB and 1% active chunks.
At the 64 KiB cutoff it gained 47–48%, 75–77%, and 66% respectively.
Dense and separate-buffer calls stayed within 2.8% at both sizes.
[Default ARM64 timings](results/arm64-audio-selected).

The experimental schedule on Ryzen reached 62,320–62,452 MiB/s on V8
(1.30–1.31×), 67,808–67,956 MiB/s on JavaScriptCore (1.33×), and
54,448–54,776 MiB/s on Wago (1.75–1.83×) at 1 MiB with 1% active
chunks. The comparison uses the prior optimizer on the same in-place
buffers. At 1 MiB, dense in-place calls and sparse separate-buffer
calls stayed within 3.5% on both JS engines. Wago measured
1.01–1.09× the prior optimizer in those controls. Dense
separate-buffer calls stayed within 1% on V8 and JavaScriptCore
and reached 1.02–1.03× on Wago.
At 64 KiB and 1% active chunks, the Wago experiment reached
**45,961–47,771 MiB/s** (**1.61–1.79×** the previous optimizer).
At the same size with fully active chunks it measured **0.995–1.057×**.
[Ryzen PCM samples](results/x64-audio).

The x64 Wago profile selects the same two PCM loops starting at 1 MiB.
Their emitted instructions match the experiment with the entry cutoff
raised from 4 KiB to 1 MiB. The full x64 cohort build changes only
`pcmMix` and `pcmResidual` in the Wago module.
At 1 MiB and 1% active chunks, the default reached
**51,948–54,286 MiB/s**, **1.76–1.82×** the previous optimizer.
The same default measured **0.99–1.07×** with fully active in-place
inputs and **1.00–1.07×** with 1% active separate inputs.
[Ryzen default PCM timings](results/x64-audio-selected).

Set `AS_SIMD_AUDIO_PROFILE=selected` when building the default fixtures.
For x64 also set `AS_SIMD_BITWISE_ENGINES=wago` in the build, capture,
and report commands. Set `AS_SIMD_SPARSE_UPDATES=0` when compiling an
application to disable this optimization.

### Copying neutral runs to a separate destination

`AS_SIMD_NEUTRAL_COPY=simd` checks the right-hand input of a disjoint
integer map for runs of zeros. It recognizes maps where a zero
right-hand operand preserves the left input, including saturating PCM
mixing, PCM residuals, bitmap difference and bitmap union. At least
1 KiB must be neutral at the start before the scan takes over.
The pass copies each neutral run in bulk and computes active groups
in the original order. After two consecutive active groups it
hands back to the ordinary loop. Bounds and overlap checks protect
the input spans and preserve the original behavior before traps.

`AS_SIMD_NEUTRAL_COPY=mixed` uses four SIMD vectors and eight GP words
to check each 128-byte group. The two scans use the same output code.
The suite times silence, sparse 64-byte updates following a silent
prefix, a dense suffix following silence, and fully dense updates.
The correctness checks also compare live cursor results, shared input
pointers, shifted overlap, and groups that end at a memory boundary.

At 1 MiB on M4 Max, the geometric means below compare the four
programs with their existing as-simd schedules. Each cell gives
the all-SIMD scan followed by the mixed scan. V8 and JavaScriptCore
compare each candidate with the control in a separate pair.

| Update input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Silent | 1.179× / 1.073× | 1.173× / 1.110× | 0.886× / 0.853× |
| Sparse islands | 0.939× / 0.890× | 0.950× / 0.896× | 0.834× / 0.800× |
| Silent prefix and dense tail | 1.080× / 1.106× | 1.144× / 1.109× | 0.923× / 0.917× |
| Dense | 0.998× / 1.000× | 1.000× / 1.006× | 0.995× / 0.997× |

In the silent-input pair against plain SIMD, the all-SIMD scan
ran PCM mix at 43,326 MiB/s on V8 (1.17×), 42,375 MiB/s on
JavaScriptCore (1.17×), and 32,972 MiB/s on Wago (1.65×).
The Wago scan was slower than its existing transform schedule.
Both scans stay opt-in. The captured inputs and Wasm buffers
were aligned to 64 bytes at the base pointer, with the runner's
16-byte gap between the two input spans.
[Aligned samples, inputs, and verified summaries](results/neutral-copy-arm64.tar.gz).

```sh
export AS_SIMD_BITWISE_SUITE=neutral-copy
atock -t build -- npm run build:transform
atock -t test -- sh corpora/bitmap/build-sparse.sh arm64
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh build/neutral-copy/wago-build
atock -t bench -d 'as-simd: separate-buffer neutral runs' -e 30m -- \
  sh corpora/bitmap/measure-neutral-copy.sh build/neutral-copy/wago-build/wago
```

### Resuming neutral scans after dense regions

`AS_SIMD_NEUTRAL_COPY=resume` samples up to eight evenly spaced
128-byte groups before choosing the sparse loop. Dense inputs use the
existing loop when none of the samples is neutral. The specialized
loop checks every skipped group, copies neutral spans for separate
outputs, and skips the copy when the output is the first input. After a
dense group it can compute up to 4 KiB before checking for neutrality
again. `resume-mixed` uses four SIMD vectors and eight GP words for
each group check.

The corpus compares PCM mix and residual, bitmap difference, and bitmap
union with stock SIMD, the current optimizer, and its prefix-only neutral
scan. The checks cover the 64 KiB admission cutoff, dense input before
silence, live cursors, aliasing, and writes before memory traps.

On Ryzen at 1 MiB, the in-place all-SIMD scan delivered these geometric
mean speedups over the previous optimizer across the four maps.

| Update input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Dense prefix, then silence | 1.73× | 1.74× | 1.75× |
| Two separated active regions | 1.77× | 1.71× | 1.67× |
| Silent | 2.41× | 2.33× | 1.64× |
| Dense | 1.00× | 0.98× | 0.99× |

The mixed SIMD/GP scan was slower than the all-SIMD scan for every
sparse pattern at 1 MiB. With a separate output, the all-SIMD scan
took longer than the prior optimizer on silent input, where the bulk
copy became the costly part of the loop. The paired rates include
both buffer sizes and comparisons with stock SIMD and the prefix-only
scan. [Ryzen samples and verified rates](results/neutral-resume-x64/).

```sh
arch=x64
root="build/neutral-copy-resume/$arch"
atock -t build -- env PATH="$PATH" GOPATH="$(go env GOPATH)" \
  GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/bitmap/neutral-resume.sh "$1" build
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner-build"
  mkdir -p "$2/runner"
  cp "$2/runner-build/wago" "$2/runner/wago"
' sh "$arch" "$root"
atock -t bench -d 'as-simd: resumable neutral maps' -e 5m -- \
  env PATH="$PATH" sh corpora/bitmap/neutral-resume.sh "$arch" measure
node corpora/bitmap/report-neutral-resume.mjs "$root" first-input late 1048576
```

The x64 V8 speed profile selects the in-place-only schedule. On Ryzen,
the selected build with a dense prefix and later silence reached
1.70–1.78× the previous optimizer at 1 MiB and 1.60–1.61× at 64 KiB,
across aligned and one-byte-offset buffers. At 1 MiB that was
1.79–1.92× stock SIMD. The independent 24-program comparison was
0.998–1.000× the prior optimizer across both sizes and placements.
The pass changed only the V8 PCM mix, PCM residual, and bitmap
difference bodies in that corpus.
[Selected timings, full-cohort comparison, and disjoint rechecks](results/neutral-resume-x64/selected/).

Set `AS_SIMD_NEUTRAL_COPY=0` to disable the default or `in-place` to
select the alias-only schedule explicitly. To reproduce the default
comparison, run `build-selected`, then `measure-selected` under
`atock`. The reporter takes the byte phase as its last argument when
reading these samples.

```sh
atock -t build -- env PATH="$PATH" sh corpora/bitmap/neutral-resume.sh x64 build-selected
atock -t bench -d 'as-simd: selected in-place map schedule' -e 2m -- \
  env PATH="$PATH" sh corpora/bitmap/neutral-resume.sh x64 measure-selected
node corpora/bitmap/report-neutral-resume.mjs build/neutral-copy-selected/x64 first-input late 1048576 1
```

### Resuming unary maps at fixed points

The unary schedule checks whether a group already equals its mapped
value. It recognizes integer and floating-point absolute value, signed
and unsigned integer clamps, constant bit masks, and the existing
brightness and threshold maps. The optimizer requires the source and
destination to be the same buffer, proves the complete span, and
resumes checking after active groups. The absolute-value check uses
the sign bits, including the signs of zero and NaN. Integer minimum
values may be recomputed and still wrap as in the original operation.

For integer clamps the scan folds vectors into one lane-wise maximum or
minimum, then checks the bound once per group. For byte comparisons that
preserve both `0x00` and `0xff`, an adjacent-bit test detects intermediate
values. The initial probe uses the same test in an integer register.

Set `AS_SIMD_RESUME_FIXED_POINT=1` for the experimental schedule.
The corpus resets the original buffer before each timed call. Its
late-active fixture contains two bursts among runs of already-mapped
values. The dense fixture forces each lane to change. Both are checked
against an independent scalar oracle, including tails, unaligned
buffers, overlapping writes and traps.

The fixed-point benchmark warms each variant for 32 calls per kernel,
with a fresh copy of the input before each call. Set
`AS_SIMD_BENCH_WARMUP` to override that count and pass the same count as
the last argument to the reporter.

```sh
arch=x64
root="build/fixed-runs/$arch"
atock -t build -- env PATH="$PATH" GOPATH="$(go env GOPATH)" \
  GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/bitmap/fixed-run.sh "$1" build
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner-build"
  mkdir -p "$2/runner"
  cp "$2/runner-build/wago" "$2/runner/wago"
' sh "$arch" "$root"
atock -t bench -d 'as-simd: fixed-point unary maps' -e 5m -- \
  env PATH="$PATH" sh corpora/bitmap/fixed-run.sh "$arch" measure
node corpora/bitmap/report-fixed-run.mjs "$root" 1048576 pcmMagnitude late 0
```

## Reproduce

Use [the pinned compiler and payload](../README.md#build-the-24-standalone-programs).
The Wago stream runner is built as described in [stream-order](../stream-order#reproduce).
The scripts use Wago revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
sh corpora/bitmap/build-schedule.sh
sh corpora/bitmap/build-grouped.sh
node corpora/bitmap/report-schedule.mjs build/twitter.min.json
node corpora/bitmap/report-grouped.mjs build/twitter.min.json
```

Capture under Hub's timing lock. `WAGO_RUNNER` is the path to the stream runner.
The two batches release the lock independently.

```sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: bitmap register schedules' -- \
  sh corpora/bitmap/measure-schedule.sh build/bitmap-schedule build/twitter.min.json \
    build/bitmap-schedule/results "$WAGO_RUNNER"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: full cohort with grouped bitwise loads' -- \
  sh corpora/bitmap/measure-grouped.sh build/bitmap-grouped build/twitter.min.json \
    build/bitmap-grouped/results "$WAGO_RUNNER"
```

For the automatic mixed sweep on Ryzen, build `bitwise-groups` and use
the same Wago runner at the revision above. The profiles use
`AS_SIMD_GROUPED_STORES=mixed2`, `mixed4`, or `mixed8` to choose the group
width, and `gp4` or `gp8` for the GP-only comparisons.

```sh
sh corpora/bitmap/build-bitwise-groups.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: mixed bitwise groups' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh x64 build/twitter.min.json \
    build/bitwise-groups/results "$WAGO_RUNNER" 65536 1048576
node corpora/bitmap/report-bitwise-groups.mjs x64 build/twitter.min.json \
  build/bitwise-groups/results 65536 1048576
```

For the native sweep, pass `native-bitwise` as the second build argument
and set `AS_SIMD_BITWISE_SUITE=native-bitwise` for the measurement and
reporting commands. Use the same size settings at either architecture.
Use `bitwise-preset` in both places to reproduce the automatic x64 rule.
Its capture uses 32 KiB, 64 KiB and 1 MiB to test around the cutoff.
The report commands also accept explicit Wasm and timing directories as their
second and third arguments. They verify the pinned input and Wasm digests,
module order, and sample medians before calculating throughput.

## Grouped SIMD bitmap selection on ARM64

The scheduler recognizes `v128.bitselect` with three independent input
streams. It can load several masks and both inputs early once it proves the
full memory span and verifies that the new order preserves forward overlap.
Other address relationships and tails use the ordered code. Wago's ARM64
profile uses its existing grouped schedules for these loops. Set
`AS_SIMD_GROUP_BITSELECT=0` to reproduce the previous transform. The V8 and
JavaScriptCore candidates explicitly request four-vector load groups. Their
default schedules are unchanged.

These are M4 Max throughput rates in MiB/s of input for `bitmapSelect`.
The handwritten control uses two GP words per vector. Both module orders
were tested against the same input.

| Engine | Size | Plain SIMD | Handwritten GP | Previous transform | Grouped SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 29,713 | 19,407 | 29,039 | 29,492 |
| JavaScriptCore | 64 KiB | 31,114 | 20,256 | 30,014 | 29,621 |
| Wago | 64 KiB | 17,344 | 14,447 | 22,308 | **24,731** |
| V8 | 1 MiB | 26,409 | 15,324 | 26,634 | 26,534 |
| JavaScriptCore | 1 MiB | 26,716 | 15,733 | 27,155 | 27,051 |
| Wago | 1 MiB | 19,446 | 15,000 | 24,959 | **26,833** |

On Wago, grouping gained 10.9% over the previous transform at 64 KiB and
7.5% at 1 MiB. The 16 KiB case was 2.0% slower. At 1 MiB the grouped loop
reached 1.38× plain SIMD and 1.79× the handwritten GP schedule. The build
checks the grouped loop, output bytes, overlapping buffers, unaligned
pointers, and writes made before traps. [Summary](results/arm64-bitselect/summary.jsonl),
[Raw samples and host state](results/arm64-bitselect/samples.tar.gz),
[Wasm and input hashes](results/arm64-bitselect/sha256.txt).

```sh
npm run build:transform
root=build/arm64-bitselect
runner="$root/wago-runner"
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
sh corpora/bitmap/build-bitwise-groups.sh arm64 arm64-bitselect
export AS_SIMD_BITWISE_SUITE=bitwise-preset AS_SIMD_BITWISE_MODULES="$root"
python3 ~/benchmark-lock.py --wait --planned-minutes 2 --owner 'as-simd: ARM64 bitmap-select scheduling' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 build/twitter.min.json "$root/results" \
    "$runner/wago" 16384 65536 1048576
node corpora/bitmap/report-bitwise-groups.mjs arm64 build/twitter.min.json "$root/results" 16384 65536 1048576
```
