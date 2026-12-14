# Scheduling multi-input SIMD loops

This experiment compares four-, eight- and sixteen-block loop groups across the 24-program cohort. It also compares the original block counter with a group counter and an output-pointer stop test. The pointer version advances input cursors independently and preserves the order of every load and store. It falls back to the counted loop if the block count could traverse the entire memory32 address space.

On Ryzen, the wider and pointer-based schedules changed V8 and JavaScriptCore throughput across the complete cohort by less than 1% at 64 KiB and 1 MiB. In Wago at 64 KiB, the broad sixteen-block experiment gained 0.8% across the cohort and 2.5% across the six weakest multi-input loops. PCM mix and luma blend had the largest gains. Group counts and the pointer stop test did not produce comparable gains across the three engines. [V8](../results/hub-stream-cursors-factor16-node-forward-65536.jsonl), [JavaScriptCore](../results/hub-stream-cursors-factor16-bun-forward-65536.jsonl), [Wago](../results/hub-stream-cursors-wago-forward.jsonl).

## Load and store scheduling in pairs

A tiled schedule loads the next pair of iterations before computing and
storing the current pair. It retains at most four iterations' worth of input
vectors. The guard checks every source and destination span and excludes
overlap that could feed a later load from a previous write. Pairs advance in
address order. The descending variant changes only the direction within each
pair, so it can preserve overlap where the destination starts below an input.

The experiment compiled all 24 kernels with each schedule. Five matched the
tiled rule. Each rate is MiB/s of input from the medians of both module
orders. The control uses the previous architecture and engine profile.

| Host and engine | Kernel | Input | Control | Schedule | Scheduled |
| --- | --- | ---: | ---: | --- | ---: |
| Ryzen V8 | PCM mix | 64 KiB | 37,292 | tiles8r | 40,907 |
| Ryzen V8 | PCM residual | 1 MiB | 34,693 | tiles8r | 36,620 |
| Ryzen JavaScriptCore | PCM mix | 64 KiB | 38,397 | loads8r | 44,013 |
| Ryzen JavaScriptCore | PCM residual | 1 MiB | 35,454 | loads8r | 39,608 |
| Ryzen Wago | Bitmap difference | 64 KiB | 26,796 | tiles8r | 28,624 |
| Ryzen Wago | Bitmap difference | 1 MiB | 29,271 | tiles8r | 31,040 |
| M4 V8 | PCM mix | 64 KiB | 47,295 | tiles8r | 30,130 |
| M4 JavaScriptCore | PCM mix | 64 KiB | 65,575 | tiles8r | 31,793 |
| M4 Wago | PCM mix | 1 MiB | 35,516 | tiles8r | 33,721 |

With an x64 engine hint, the transform selects the descending tiled schedule
for V8 signed halfword mix and difference loops and for Wago two-input
bitwise loops. JavaScriptCore loads the entire eight-vector group for the
halfword loops. The PCM schedules start at 16 KiB, and the Wago bitwise
schedule starts at 4 KiB. Set `AS_SIMD_STREAM_PRESET=0` to compare with
the previous profile. The experimental schedules are available through
`AS_SIMD_GROUPED_STORES`.

### Automatically selected x64 profiles

MiB/s at 64 KiB on the Ryzen 7 7800X3D.

| Engine | Kernel | Plain SIMD | Handwritten | Previous transform | Selected |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | PCM mix | 33,186 | 37,724 | 38,272 | 41,697 |
| V8 | PCM residual | 32,999 | 38,150 | 37,425 | 41,044 |
| JavaScriptCore | PCM mix | 29,371 | 40,027 | 37,734 | 43,321 |
| JavaScriptCore | PCM residual | 25,431 | 38,654 | 38,958 | 44,025 |
| Wago | Bitmap difference | 18,088 | 27,276 | 26,601 | 28,439 |

Across all 24 programs at 64 KiB, the final x64 profiles reached 2.01×,
2.07× and 1.95× plain SIMD on V8, JavaScriptCore and Wago, respectively.
At the 16 KiB PCM cutoff the selected schedules gained 4–12% on the two
PCM functions. JavaScriptCore's PCM residual still lost 4.2% at 4 KiB.

Build the [Wago stream runner](../stream-order#reproduce) with revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set
`WAGO_STREAM_RUNNER` to its executable path. Use the [pinned compiler and
Twitter fixture](../README.md#build-the-24-standalone-programs).

```sh
npm run build:transform
arch=x64
input=build/twitter.min.json
out=build/stream-tiles/capture
sh corpora/stream-cursors/build-tiles.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: pairwise stream scheduling' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$input" "$out"
```

Use `arch=arm64` on Apple Silicon. Pass
`corpora/stream-cursors/tile-results` in place of the capture directory to
verify the [archived samples](tile-results).

Add `--preset 1024 4096 16384 65536 1048576` after the runner path to
compare the automatically selected schedules with the previous transform,
plain SIMD, and handwritten SIMD.

## Wago-targeted schedule

The x64 Wago profile recognizes a vector store of either signed saturating halfword addition or rounded unsigned byte average over two vector loads. For at least 4 KiB, the main loop processes sixteen vectors per group. Four-vector groups handle smaller inputs and the remainder. The same source code enables the schedule with `AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago`. Set `AS_SIMD_WAGO_WIDE_STREAMS=0` for the previous schedule.

Rates are MiB/s of input on the Ryzen 7 7800X3D. Each number combines median timings from both module orders.

| Kernel | Input | Plain SIMD | Handwritten | Previous Wago profile | Current Wago profile |
| --- | ---: | ---: | ---: | ---: | ---: |
| PCM mix | 1 KiB | 2,542 | 2,683 | 2,682 | 2,693 |
| Luma blend | 1 KiB | 2,597 | 2,670 | 2,696 | 2,723 |
| PCM mix | 64 KiB | 16,535 | 24,219 | 23,740 | 25,137 |
| Luma blend | 64 KiB | 17,049 | 24,682 | 24,373 | 25,523 |
| PCM mix | 1 MiB | 17,049 | 24,668 | 24,128 | 25,743 |
| Luma blend | 1 MiB | 18,730 | 27,832 | 27,791 | 28,901 |

The unguarded sixteen-vector variant lost 3–6% at 1 KiB. With the cutoff, the matched controls and candidates were within 2.2% at 64 bytes, 1 KiB and 4 KiB. The complete tuned cohort reached 1.87× plain SIMD and 1.12× handwritten at 64 KiB, and 1.98× plain SIMD and 1.13× handwritten at 1 MiB. These runs use the Wago engine profile in both transformed controls. [Short inputs](../results/hub-wago-width-gated-forward-1024.jsonl), [64 KiB](../results/hub-wago-width-gated-forward-65536.jsonl), [1 MiB](../results/hub-wago-width-gated-forward-1048576.jsonl).

## ARM64 Wago

`AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago` uses eight-vector groups for
eligible vector stores fed by two or three loads. Each iteration preserves
the original order of the loads and store. Set `AS_SIMD_PORTABLE_STREAMS=0`
to restore the previous compact loop. The four- and sixteen-vector
experiments were competitive on individual kernels. Eight vectors gave the
best balance across the five streams, including the three-load RAID loop.

Rates are MiB/s on M4 Max at 1 MiB, combining medians from opposite orders.

| Kernel | Plain SIMD | Handwritten SIMD | Prior transform | Automatic |
| --- | ---: | ---: | ---: | ---: |
| PCM mix | 22,793 | 28,154 | 22,646 | 29,667 |
| PCM residual | 23,232 | 29,238 | 23,164 | 29,679 |
| Luma blend | 23,527 | 29,280 | 23,396 | 30,286 |
| Bitmap difference | 23,522 | 29,295 | 23,654 | 30,186 |
| RAID parity | 19,239 | 22,509 | 19,184 | 23,341 |

Against the prior transform, the five gained 22–25% at 64 KiB, 22–31%
at 1 MiB, and 10–12% at 4 KiB. Rates at 64 and 256 bytes stayed within
1.4% of the prior transform. The 24-program geometric mean reached 2.28×
plain SIMD at 64 KiB and 2.44× at 1 MiB. Twelve programs reached 1.5×
plain SIMD at each size. [64-byte comparison](../results/arm64-window-streams-wago-forward-64.jsonl),
[4 KiB comparison](../results/arm64-window-streams-wago-forward-4096.jsonl),
[64 KiB cohort](../results/arm64-window-streams-wago-forward-65536.jsonl),
[1 MiB cohort](../results/arm64-window-streams-wago-forward-1048576.jsonl).

```sh
npm run build:transform
sh corpora/stream-cursors/arm64-wago-build.sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 multi-input SIMD' -- \
  sh corpora/stream-cursors/arm64-wago-measure.sh build/twitter.min.json \
    build/arm64-wago-stream-results "$WAGO_STREAM_RUNNER" 64 256 1024 4096 65536 1048576
node corpora/byte-windows/report-native.mjs build/window-native build/twitter.min.json \
  build/arm64-wago-stream-results
```

Use the stream runner and the pinned Wago revision below.

### Single-input vector loops

The ARM64 Wago profile also selects eight-vector groups for single-load
stores that apply a unary or binary vector operation. Set
`AS_SIMD_STREAM_FACTOR=4` to restore four-vector groups. The width sweep
compared normal loop counts, group counts, and cursor termination at four,
eight, and sixteen vectors. Eight vectors gave comparable throughput to
sixteen with a smaller loop body. The byte-shuffle kernel kept four vectors.

On M4 Max at 1 MiB, six kernels reached 1.61–1.65× plain SIMD. Rates are
MiB/s of input from medians combined across both module orders.

| Kernel | Plain SIMD | Handwritten SIMD | Four-vector control | Automatic |
| --- | ---: | ---: | ---: | ---: |
| PCM magnitude | 25,447 | 35,467 | 35,484 | 41,712 |
| Luma brightness | 25,789 | 35,797 | 35,517 | 41,965 |
| Image threshold | 25,517 | 35,734 | 35,764 | 41,591 |
| Float gain | 25,570 | 35,496 | 35,731 | 41,662 |
| Float bias | 25,757 | 35,587 | 35,835 | 41,430 |
| Complex conjugation | 25,357 | 35,365 | 35,391 | 41,849 |

At 64 KiB, the new schedule gained 8–11% over the prior transform. At
64–1,024 bytes it stayed within 2%. Across the full cohort, the combined
ARM64 Wago profile reached 2.34× plain SIMD at 64 KiB and 2.54× at 1 MiB.
Thirteen and eighteen programs reached 1.5× at the two sizes.
[64 KiB](../results/arm64-window-unary-wago-forward-65536.jsonl),
[1 MiB](../results/arm64-window-unary-wago-forward-1048576.jsonl),
[Short inputs](../results/arm64-window-unary-wago-forward-256.jsonl).

Pass `unary` to `arm64-wago-build.sh` and `--unary` before the payload
argument to `arm64-wago-measure.sh` to reproduce this comparison.

### Single-table byte permutations

ARM64 Wago lowers eligible one-input byte permutations with a strict
swizzle. This selects one table lookup on the pinned backend. Contiguous
windows and the backend's dedicated 32-bit rotates keep their existing
shuffles. The compiler retains the shuffle when an unused input has a
side effect or can trap. Set `AS_SIMD_ONE_INPUT_SWIZZLE=0` to isolate the
rule. It also applies after recognized scalar endian loops are widened.

| Packed byte swap on M4 Max, MiB/s | Plain SIMD | Handwritten SIMD | Prior transform | Automatic |
| --- | ---: | ---: | ---: | ---: |
| 64 KiB | 22,194 | 24,782 | 25,634 | 34,439 |
| 1 MiB | 25,011 | 28,268 | 29,200 | 43,656 |

At 1 MiB the rule also raised the shuffle-based ChaCha20 implementation
from 402.8 to 433.0 MiB/s. The plain shuffle source reached 397.6 MiB/s
and the complementary-shift source reached 376.2 MiB/s. The outputs
matched OpenSSL. The BLAKE3 Wasm was byte-identical with the rule on and
off. On Ryzen Wago, the experimental swizzle slowed byte swap by about
10% at the same four-vector group width, so it remains ARM64-specific.
[Byte swap](../results/arm64-window-swizzle-wago-forward-1048576.jsonl),
[ChaCha20](../results/arm64-window-chacha-wago-forward-1048576.jsonl).

Pass `swizzle` or `chacha` to `arm64-wago-build.sh` and the corresponding
`--swizzle` or `--chacha` option to `arm64-wago-measure.sh`. The ChaCha20
capture uses 64 KiB and 1 MiB.

### Descending access order

ARM64 Wago groups eligible two-input stores in eights and three-input
stores in fours. Within a group it loads each input stream from the
largest offset down, then writes the outputs in the same direction.
Grouping starts at 4 KiB. It checks complete spans and write-to-read
dependencies once, with the original schedule for potentially trapping
or alias-sensitive accesses. Set `AS_SIMD_GROUPED_STORES=0` to isolate the
rule. For explicit experiments, `loads2`, `loads4`, and `loads8` visit
offsets in ascending order, and an `r` suffix reverses the order.

| M4 Max, 1 MiB input, MiB/s | Plain SIMD | Handwritten SIMD | Prior transform | Automatic |
| --- | ---: | ---: | ---: | ---: |
| PCM mix | 23,296 | 29,226 | 30,333 | 35,307 |
| PCM residual | 23,539 | 29,491 | 30,394 | 35,003 |
| Luma blend | 23,127 | 29,480 | 30,012 | 35,002 |
| Bitmap difference | 23,818 | 29,635 | 30,657 | 35,452 |
| RAID parity | 18,108 | 21,923 | 22,536 | 24,188 |

The five kernels gained 7–17% over the prior transform at 1 MiB. At 4 KiB
they gained 3–8%, and at 64 bytes through 1 KiB they stayed within 2.5%.
Across all 24 programs the geometric mean against plain SIMD reached
2.40× at 64 KiB, 2.64× at 1 MiB, and 2.64× at 4 MiB. Thirteen, twenty-one,
and nineteen programs, respectively, reached 1.5× at those sizes.
[4 KiB](../results/arm64-window-memory-wago-forward-4096.jsonl),
[64 KiB](../results/arm64-window-memory-wago-forward-65536.jsonl),
[1 MiB](../results/arm64-window-memory-wago-forward-1048576.jsonl),
[4 MiB](../results/arm64-window-memory-wago-forward-4194304.jsonl).

Pass `memory` to `arm64-wago-build.sh` and `--memory` before the payload
argument to `arm64-wago-measure.sh` to reproduce this comparison.

## Reproduce

Use the [pinned compiler and payload](../README.md#build-the-24-standalone-programs). The build checks outputs against plain SIMD, including aliases, unaligned pointers, loop tails, partial writes on traps and live loop variables.

```sh
npm run build:transform
sh corpora/stream-cursors/build.sh
sh corpora/stream-cursors/wago-build.sh
python3 ~/benchmark-lock.py --wait --owner 'as-simd: multi-input SIMD width' -- \
  sh corpora/stream-cursors/measure.sh build/corpora/stream-cursors \
  build/twitter.min.json build/stream-cursors/results 65536
node corpora/stream-cursors/report.mjs build/twitter.min.json build/stream-cursors/results
```

Use the [Wago stream runner](../stream-order#reproduce) at revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Pass `stream-sweep` as the final argument with `build/corpora/stream-cursors`, or `wago-width-gated` with `build/corpora/wago-width`. Set `AS_SIMD_STREAM_SWEEP_BYTES` to the input length and capture `forward` and `reverse` under the host lock. The verifier checks the archived Wasm digests and recomputes the rates.

## Three-input bitwise streams

`AS_SIMD_GROUPED_STORES=fold4r`, `fold8r`, or `fold16r` combines two input
streams first and keeps their partial results live. It loads the third
stream and stores outputs in pairs. The late pairs advance in address
order to preserve forward-safe overlap. The original loop handles other
address relationships and spans that can trap.

The corpus includes RAID parity, a masked delta, and clearing two masks
from a destination bitmap. The build checks that each optimized module
contains the grouped loops and compares aligned and unaligned spans,
overlap, output before traps, and short tails with plain SIMD.
`loads4r` loads all three streams before computing the group. `pairs4m`
alternates SIMD results and GP word results. `gp4` computes the grouped
loop in GP words and uses SIMD for cleanup.

On M4, each cell below shows the previous transform followed by the best
tested width for that engine at 1 MiB, in MiB/s. V8 uses four blocks in the
comparison, and JavaScriptCore and Wago use eight.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| RAID parity | 25,697 → 27,934 | 27,245 → 27,703 | 26,123 → 26,645 |
| Masked delta | 25,686 → 27,864 | 27,078 → 27,660 | 26,197 → 25,975 |
| Bitmap clear | 25,967 → 27,693 | 26,837 → 27,362 | 26,110 → 27,241 |

At 64 KiB, Wago's sixteen-block schedule gained 6–7% across the three
kernels. The mixed four-block and all-GP schedules were slower across all
three engines at both sizes. [Raw schedule sweep](ternary-results/arm64).

The x64 JavaScriptCore and Wago profiles select eight-block folding. On
Ryzen at 1 MiB it raised RAID parity from
22,957 to 25,111 MiB/s on Wago and from about 36,000 to 38,001 on
JavaScriptCore. V8 favored four blocks for this kernel. Pass
`--ternary-preset` on x64 to compare the presets directly with handwritten SIMD.
[Ryzen schedule sweep](ternary-results/x64).

In the direct Ryzen comparison at 1 MiB, the automatic schedule beat
handwritten SIMD on all three kernels. Wago reached 26,194 versus
23,566 MiB/s for RAID parity, 25,048 versus 23,151 for masked delta,
and 25,017 versus 22,815 for bitmap clear. The corresponding
JavaScriptCore gains were 8.2%, 4.0%, and 7.3%.
[Direct comparisons and raw samples](ternary-results/x64-preset).

The ARM64 V8 profile selects four-block folding for eligible three-input
bitwise streams. At 1 MiB, the selected build reached 27,390 MiB/s for RAID
parity versus 27,180 for handwritten SIMD. The masked delta reached 27,690
versus 27,165, and bitmap clear reached 27,206 versus 26,807. Across the
three kernels and five sizes from 4 KiB to 1 MiB, it gained 2–13% over the
previous transform and stayed within 1.1% of handwritten SIMD or better.
Pass `--ternary-preset` to reproduce the direct handwritten comparison.
[Preset samples](ternary-results/arm64-preset).

### Folded loops with a shared displacement

`AS_SIMD_GROUPED_STORES=fold4rend` or `fold8rend` keeps the partial-result
schedule and uses one negative byte displacement for all input and output
addresses. Before entering the loop, the span check proves that the grouped
loads and stores fit in memory and that reordering preserves forward
overlap. The original loop handles other spans and the last few vectors.

The addressing sweep pairs the same folding width with and without the
shared displacement. It also includes a direct handwritten comparison.

On ARM64 Wago, the shared displacement raised the three four-vector
folded kernels by 16–17% at 16 KiB and 7–11% at 64 KiB. At 1 MiB,
all three stayed within 1%. The eight-vector loop gained roughly 5% at
64 KiB. [Four-vector results](ternary-results/addressing-arm64-4),
[eight-vector results](ternary-results/addressing-arm64-8).

ARM64 Wago now selects four-vector folding with the shared displacement
for inputs from 4 to 64 KiB. In the direct default comparison, the three
kernels gained 10–11% at 4 KiB, 23–25% at 16 KiB, and 11–12% at 64 KiB.
The 16 KiB RAID parity kernel reached 21,848 MiB/s from 17,538. The 1 MiB
comparison stayed within 1.2%. [Default comparison](ternary-results/addressing-arm64-selected).
Set `AS_SIMD_FOLD_END_INDEX=0` to disable the short-buffer schedule.

On Ryzen, the eight-vector shared-displacement candidate stayed within 3.3%
of the current schedule in V8 and JavaScriptCore. In Wago it ran 2.6–5.3%
slower across all three sizes, so x64 keeps its existing addressing schedule.
[Ryzen eight-vector results](ternary-results/addressing-x64-8).

```sh
arch=arm64
width=4
export AS_SIMD_TERNARY_MODULES="build/stream-ternary-addressing/$width"
out="$AS_SIMD_TERNARY_MODULES/results-$arch"
node corpora/stream-cursors/build-ternary.mjs "$arch" addressing "$width"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: folded loop addressing' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json "$out" \
    "$WAGO_STREAM_RUNNER" --ternary-addressing 16384 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Use the `addressing-current` build mode and a separate output directory to
compare with the runtime's default transform. Use `addressing-selected`
on ARM64 to compare the default with the short-buffer selection disabled.

### Tiling three-input bitwise maps

`AS_SIMD_GROUPED_STORES=fold4tile`, `fold8tile`, and `fold16tile` start
the next pair's first two inputs while the current pair loads its third
input. They retire the current pair before computing the next partial
results, keeping two partial vectors live at a time. The existing span
and forward-overlap guards cover every reordered access. Unsafe spans
and final vectors use the ordinary loop.

The ARM64 JavaScriptCore speed profile uses eight-vector tiles from
1 MiB for eligible three-input bitwise loops. Set `AS_SIMD_FOLD_TILED=0`
to compare with the preceding profile. The sweep measures RAID parity,
masked delta, and bitmap clear with both 64-byte-aligned spans and spans
offset by one byte. Wago's aligned RAID parity already reached 1.53×
plain SIMD at 64 KiB, and the tiled experiment was slower there. Its
1 MiB aligned control reached 1.37× plain SIMD. V8 stayed within roughly
2% of its previous RAID parity rate at 1 MiB across the tested tiles.

In the direct 1 MiB JavaScriptCore comparisons, the shipping preset
produced the following aligned-buffer rates in MiB/s per input. Each
ratio uses its own pair of module runs in both execution orders.

| Kernel | Previous → selected | vs. stock SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: |
| RAID parity | 28,217 → 29,922 | 1.07× | 1.05× |
| Masked delta | 27,946 → 29,842 | 1.06× | 1.04× |
| Bitmap clear | 27,621 → 29,351 | 1.06× | 1.05× |

At a one-byte offset, the preset gained 3.1–4.8% over the preceding
profile at 1 MiB. At 64 KiB the preset stayed within 2.1% of that
profile at both offsets. Only `raidParity` changed in the 24-program
JavaScriptCore build, and all 24 passed the byte-for-byte output
comparison. The three-kernel corpus also passed the large overlap,
tail, and trap checks. [Raw samples and summaries](ternary-results/tiled-arm64.tar.gz).

```sh
npm run build:transform
arch=$(node -p process.arch)
input=build/twitter.min.json
root=build/stream-ternary-tile
node corpora/stream-cursors/build-ternary.mjs "$arch" fold-tile
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: three-input tiling' -- sh -eu -c '
  for phase in 0 1; do
    AS_SIMD_BUFFER_PHASE=$phase sh corpora/stream-cursors/measure-tiles.sh \
      "$1" "$2" "$3/results-phase-$phase" "$3/wago-build/wago" --ternary-tile 65536 1048576
  done
' sh "$arch" "$input" "$root"
for phase in 0 1; do
  AS_SIMD_BUFFER_PHASE=$phase node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results-phase-$phase"
done
```

Use `fold-tile-selected` and `--ternary-tile-preset` for the JavaScriptCore
default comparisons. Those commands use `build/stream-ternary-tile-preset`
and the JavaScriptCore timing pass runs without a Wago runner.

### Carrying folded pairs into the next group

`AS_SIMD_GROUPED_STORES=fold4pipe` and `fold8pipe` combine the first
pair of the next group before storing the last pair of the current
group. They retain two partial vectors across the backedge and drain
the last group without reading past the input. The existing span and
alias guards apply before any loads move across stores.

On M4 Wago the eight-vector pipeline reached **25,871 MiB/s** for RAID
parity at 1 MiB, **1.41× plain SIMD** and **1.02×** the default
transform. At 64 KiB it reached **0.895×** the default. At 1 MiB,
JavaScriptCore gained 4.6% over the default on this kernel and V8
lost 2.3%. [M4 pipeline samples](ternary-results/pipeline-arm64).

```sh
npm run build:transform
arch=arm64
out="build/stream-ternary-pipeline/results-$arch"
node corpora/stream-cursors/build-ternary.mjs "$arch" fold-pipeline
python3 ~/benchmark-lock.py --wait --owner 'as-simd: folded loop pipeline' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json "$out" \
  "$WAGO_STREAM_RUNNER" --ternary-pipeline
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

### Reproduce the original sweep

```sh
node corpora/stream-cursors/build-ternary.mjs "$arch"
out="build/stream-ternary/results-$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: three-input bitwise stream scheduling' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" --ternary
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

## Immediate stores after each input pair

`AS_SIMD_GROUPED_STORES=pairs4` and `pairs8` load two consecutive
vectors from each input, compute both outputs, and store them before
loading the next pair. `pairs8r` reverses offsets within each pair.
`pairs4m` uses SIMD for one bitwise result and two GP words for the
other. The entry guard checks the full spans and uses the original
loop for accesses that could change traps or aliasing behavior.

```sh
npm run build:transform
arch=arm64
sh corpora/stream-cursors/build-tiles.sh "$arch" pairs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: immediate SIMD store pairs' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
  build/stream-pairs/results "$WAGO_STREAM_RUNNER" --pairs 4096 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/stream-pairs/results
```

On M4 V8, the four-vector immediate-pair experiment had the following
geometric mean speedups over the current transform across PCM mix, PCM
residual, luma blend, and bitmap difference. For the optimizing-tier
comparison, invoke the JavaScript runner with `node --no-liftoff`.

| Input | Normal V8 | TurboFan only |
| --- | ---: | ---: |
| 4 KiB | 1.31× | 1.32× |
| 8 KiB | 1.40× | 1.44× |
| 16 KiB | 1.49× | 1.43× |
| 32 KiB | 1.39× | 1.41× |
| 64 KiB | 0.62× | 0.63× |

The full comparison includes the handwritten implementation and Wago.
Immediate stores gave the strongest gains in the smaller M4 V8 inputs.
Mixing GP words into the bitwise loops was slower than their existing
SIMD schedules at 64 KiB on both hosts.
[Six runtime profiles](pair-results), [V8 size sweep](pair-cutoff/normal),
[TurboFan-only size sweep](pair-cutoff/turbofan).

The ARM64 V8 profile selects four-vector groups for PCM mix, PCM residual,
luma blend, and bitmap difference at inputs from 4 through 32 KiB. It first
checks the span and aliasing guard. The original scheduler handles other
sizes. Set `AS_SIMD_STREAM_PRESET=0` to isolate the previous build.
Use `--pairs-preset` in place of `--pairs` in the measurement command to
compare the default directly with handwritten SIMD on V8.

At 16 KiB on M4 V8, the default reached these rates in MiB/s:

| Kernel | Previous transform | ARM64 V8 default |
| --- | ---: | ---: |
| PCM mix | 51,022 | 71,413 |
| PCM residual | 49,380 | 72,738 |
| Luma blend | 50,137 | 72,459 |
| Bitmap difference | 50,338 | 72,988 |

At 16 KiB the default gained 44% across the four kernels and matched
the four-vector handwritten loops in direct comparisons. Across all
24 programs, it gained 6.1% over the previous transform at that size.
[Default-build samples](pair-preset-results).

At 2 KiB and 1 MiB, the initial comparisons across the four affected
kernels reached 0.95× and 0.96× the previous transform. Independent
repeat runs reached 1.05× and 1.02×. The same Wasm compiled as both sides
of the comparison reached 1.00× and 0.95× in those repeat batches.
[Fallback and identical-build comparisons](pair-fallback-results).

## Software pipelining across the backedge

`AS_SIMD_GROUPED_STORES=pipeline4` primes the first pair of SIMD input
vectors before entering the loop. After that pair feeds its stores, the
scheduler refills its slots with the next group's first pair while the
current group still has stores pending. The last group drains without
loading past the checked input spans. `pipeline8r` groups eight vectors
and reads the higher offset first inside each pair. `pipeline4c` keeps
the final-group check inside the loop and duplicates only the last two
stores and cursor advances. The existing guard preserves the original
ordered loop for forward overlap and potentially trapping spans.

The table uses geometric means of paired throughput ratios across PCM mix,
PCM residual, luma blend, bitmap difference, and RAID parity at 64 KiB.
The JavaScript profiles use a common default control in separate pairs
with both module orders. The Wago variants share the same process.

| Host and engine | Four-vector pipeline vs four-vector tile | Eight-vector pipeline vs eight-vector tile |
| --- | ---: | ---: |
| M4 Max V8 | 1.05× | 1.00× |
| M4 Max JavaScriptCore | 1.05× | 1.03× |
| M4 Max Wago | 0.92× | 1.03× |
| Ryzen V8 | 0.99× | 1.00× |
| Ryzen JavaScriptCore | 0.99× | 0.99× |
| Ryzen Wago | 0.91× | 0.95× |

On M4 V8, compact draining reduced the full four-vector pipeline module
from 11,461 to 11,132 bytes. Across both hosts, all sizes, and all engines,
its five-kernel geometric mean stayed within about 2% of the original
pipeline in direct comparisons. In the Ryzen 64 KiB repeat, the eight-vector
pipeline reached 1.24× plain SIMD on V8, 1.53× on JavaScriptCore, and 1.46×
on Wago. The existing defaults were faster on all three. The variants
remain opt-in. M4 was on AC with virtualization and browser activity. Hub
recorded concurrent Rust compilation in the initial sweep. The table uses
the Ryzen repeat, whose host samples showed lighter background work.
[Full sweep](pipeline-results/sweep), [compact drain](pipeline-results/compact),
[Ryzen 64 KiB repeat](pipeline-results/repeat).

The Ryzen repeat used the same five kernels and reported these geometric
mean rates in MiB/s of input.

| Engine | Plain SIMD | Handwritten SIMD | Current default | Eight-vector pipeline |
| --- | ---: | ---: | ---: | ---: |
| V8 | 33,518 | 40,036 | 42,012 | 41,713 |
| JavaScriptCore | 26,735 | 39,265 | 41,680 | 40,841 |
| Wago | 17,749 | 26,517 | 27,317 | 25,950 |

The build checks all 24 programs against plain and handwritten SIMD. It
also verifies exact memory boundaries, writes made before traps, and the
input and output cursors that remain live after a grouped loop.

```sh
npm run build:transform
arch=arm64
sh corpora/stream-cursors/build-tiles.sh "$arch" pipeline
python3 ~/benchmark-lock.py --wait --owner as-simd-stream-pipeline -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
  build/stream-pipeline/results "$WAGO_STREAM_RUNNER" --pipeline 16384 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/stream-pipeline/results
```

Use `x64` on Hub, or `--pipeline-compact` to compare the two drain layouts.
Use the pinned [Wago runner instructions](#reproduce) before collecting either
batch.

## Separating the ordered stream fallback

Set `AS_SIMD_OUTLINE_STREAM_TAIL=1` to move the original ordered loop
into a helper when the loop occupies the whole function and its
cursors are private. The scheduled paths pass their current locals
to the helper if work remains. Functions that use their cursor values
after the loop keep the existing lowering.

The ARM64 V8 and JavaScriptCore luma-blend entry points drop from six
loops to five, with the ordered loop in the helper. The corresponding
Wago entry drops from five to four. The full ARM64 Wasm modules grow by
roughly 1.4–2.0 KiB across the three profiles. The option is experimental.

```sh
npm run build:transform
sh corpora/stream-cursors/build-tiles.sh arm64 outline
sh corpora/stream-cursors/build-tiles.sh x64 outline
```

The driver checks all 24 program outputs, traps and preceding writes,
unaligned and overlapping spans, and a negative case with live cursors.

The M4 Max comparison used all 24 programs and both module orders.
The table gives geometric-mean speedups over the default profile.
Thirteen programs moved a loop into a helper on each runtime.

| Engine | Input size | All 24 | 13 outlined | 11 without outlining |
| --- | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 0.969× | 0.944× | 1.000× |
| V8 | 1 MiB | 0.997× | 0.993× | 1.002× |
| JavaScriptCore | 64 KiB | 1.000× | 0.998× | 1.003× |
| JavaScriptCore | 1 MiB | 1.009× | 1.022× | 0.995× |
| Wago | 64 KiB | 0.795× | 0.653× | 1.004× |
| Wago | 1 MiB | 0.846× | 0.734× | 1.002× |

Wago's luma blend went from 33,023 to 15,990 MiB/s at 64 KiB, with
the same 0.484× ratio in each order. V8's vector gain fell from
70,497 to 55,752 MiB/s at 64 KiB. The apparent gain for V8 PCM mix
at 1 MiB varied from 1.00× to 1.26× between orders. JavaScriptCore
vector gain at that size varied from 1.00× to 1.28×. The default
profiles keep their original lowering. Host snapshots record AC
power and background virtualization, Docker, and indexing activity.
[Timing samples and summaries](outline-results-arm64.tar.gz).

```sh
out=build/stream-outlined/results
runner=build/stream-outlined/wago-build
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: ARM64 outlined SIMD fallbacks' -- \
  sh corpora/stream-cursors/measure-tiles.sh arm64 build/twitter.min.json "$out" "$runner/wago" --outline
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

## Guarded memory offsets

`AS_SIMD_GROUP_MEMARGS=1` moves the constant displacement of each vector
into its Wasm load or store for eligible grouped loops. The existing
complete-span guard proves the displacement cannot wrap the 32-bit address.
The change shrank the Wago cohort module from 26,749 to 26,692 bytes.
In RAID parity it moved seven additions into memory offsets.

On M4 Max, the change stayed within 1% of the current transform by
geometric mean across all 24 kernels, two input sizes, and three engines.
At 1 MiB Wago's PCM mix reached 36,985 MiB/s (1.013× the current transform)
and RAID parity reached 25,511 MiB/s (0.996×). The option is off by default.
The cohort oracle and both overlap and trap suites passed. The host was on
AC with background virtualization and desktop activity.
[Raw samples and host state](memargs-results/arm64.tar.gz),
[Wasm and input hashes](memargs-results/arm64.sha256),
[Paired results](memargs-results/arm64.txt).

```sh
out=build/stream-memargs
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-runner" corpora/stream-order/wago.go
sh corpora/stream-cursors/memargs.sh build
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: ARM64 grouped memory offsets' -- \
  sh corpora/stream-cursors/memargs.sh measure build/twitter.min.json "$out/wago-runner/wago"
```
