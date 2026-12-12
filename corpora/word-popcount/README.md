# Bitmap population counts

The three kernels count bits in each 64-bit word of a bitmap, an
intersection, or an XOR. The SIMD source widens per-byte counts and
sums them. The existing GP schedule keeps the SIMD loads and
extracts each word for its final count and store.

With `AS_SIMD_POPCOUNT_LOADS=1`, the transform can read the words
directly in GP registers. A function-local optimizer exposes bitmap
loads hidden behind constant dispatch. The rewrite reads both halves
of the source before storing either result. It stores the high
result first so an out-of-bounds vector store traps before writing
anything. Live intermediate vectors keep the existing schedule.

The build compares plain SIMD, the existing GP schedule, the existing
schedule with constant dispatch removed, handwritten GP, and automatic
GP loads. It checks output counts, overlap, and partial progress at
memory bounds. The automatic modules also pass validation with Wasm
SIMD disabled.

```sh
npm run build:transform
arch=x64
sh corpora/word-popcount/bench-loads.sh "$arch" build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: bitmap popcount loads' -- \
  sh corpora/word-popcount/bench-loads.sh "$arch" measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "build/word-popcount-loads/results/$arch"
```

Use the [pinned Wago runner](../stream-order#reproduce). The
`prior` profile uses the existing load schedule, and `control`
also simplifies the constant dispatch to isolate the effect of
changing the loads.

## Apple M4 Max

Each cell gives plain SIMD, SIMD loads with GP counting, and GP
loads with GP counting in MiB/s at 1 MiB. The JavaScript comparisons
use separate pairs with the same optimized control.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Cardinality | 38,235 / 25,045 / 26,887 | 38,444 / 26,600 / 27,754 | 21,298 / 14,455 / 15,667 |
| Intersection | 32,435 / 20,668 / 18,106 | 28,696 / 23,326 / 22,089 | 17,767 / 14,143 / 13,443 |
| Hamming distance | 32,512 / 20,578 / 18,089 | 28,663 / 18,067 / 19,732 | 18,003 / 14,232 / 13,645 |

Native SIMD led on all three engines. The direct-load schedule
improved cardinality over the existing GP schedule, and the two-input
results varied with the engine. ARM64 selects native SIMD by default.
The capture ran on AC power with background VM activity.
[Raw samples at 64 KiB and 1 MiB](load-results/arm64)

On Ryzen at 1 MiB, the direct GP load and count schedule reached
19,640–30,274 MiB/s on V8, 17,793–23,992 on JavaScriptCore, and
12,609–17,417 on Wago. All nine comparisons beat plain SIMD, which
ran at 8,990–13,639 MiB/s. At `-O3`, AMD64 V8 and JavaScriptCore
use direct loads for single-input cardinality. Wago also uses
them for intersection and Hamming distance. Against the control
with constant dispatch already removed, cardinality gained
**28–34%** on V8, **11–19%** on JavaScriptCore, and **20–22%** on
Wago across the two sizes. Wago's two-input counters gained
**3–8%**. The build compares each selected default against the
corresponding timed function body. Set `AS_SIMD_POPCOUNT_LOADS=0`
to disable the direct loads or `1` to select them for all matched
inputs.
[Ryzen samples at 64 KiB and 1 MiB](load-results/x64)

### Shorter horizontal sums on ARM64

Each 32-bit population count fits in six bits. The optimizer moves
the low half of each word next to its partner and uses one unsigned
pairwise widening add. The result retains the original two 64-bit
lanes and avoids shifting, adding, and masking those lanes.

Rates at 1 MiB on M4 Max are in MiB/s of input. The JavaScriptCore
control and handwritten figures come from separate pairs. Wago
rotated all profiles through the same process.

| Kernel | JSC prior | JSC handwritten | JSC fixed shuffle | Wago prior | Wago handwritten | Wago swizzle |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Cardinality | 38,628 | 43,715 | **44,354** | 22,336 | 24,104 | **24,175** |
| Intersection | 28,705 | 35,089 | **35,174** | 18,269 | 19,446 | **19,488** |
| Hamming distance | 29,135 | 34,590 | **35,541** | 18,125 | 19,454 | **19,406** |

The selected profiles gained **14.8–22.5%** on JavaScriptCore and
**6.7–8.2%** on Wago at 1 MiB. Both also gained at 64 KiB.
V8 keeps the prior code because both permutations reduced throughput.
The capture ran on AC power with background Docker and VM activity.
[Raw M4 Max samples at 64 KiB and 1 MiB](shuffle-results/arm64)

To reproduce, set `AS_SIMD_BITMAP_SUITE=word-popcount-shuffle` for
the build and timing commands above and point the report script at
`build/word-popcount-shuffle/results/$arch`. The `auto` profile uses
swizzle and `shuffle` uses a fixed permutation. At `-O3`, ARM64
JavaScriptCore selects the fixed shuffle and Wago selects swizzle.
Use `AS_SIMD_LANE_POPCOUNT_HORIZONTAL=0` to restore the prior reduction,
or select `swizzle` or `shuffle` explicitly.

## Fuse bitmap writes and counts

The transform detects a vector store loop followed by a population
count over its output. It forwards the just-computed vector to the
count, including any pure masking applied by the reduction, and
keeps the original loops as the fallback for unsafe ranges. On ARM64,
two independent vector accumulators collect counts across groups
of 128 blocks and widen before adding to the scalar total.

At 1 MiB on M4 Max, each cell gives plain SIMD, handwritten SIMD,
and automatic fusion in MiB/s of input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Intersection and count | 15,525 / 35,215 / **34,558** | 14,914 / 42,536 / **37,255** | 11,843 / 22,823 / **23,859** |
| Union and count | 15,392 / 35,902 / **35,246** | 15,608 / 37,640 / **36,626** | 11,251 / 23,174 / **23,695** |
| XOR and count | 14,978 / 35,222 / **35,453** | 15,879 / 37,480 / **38,104** | 11,729 / 23,270 / **24,250** |

The default was **2.01–2.50×** plain SIMD at 1 MiB and
**1.99–3.91×** at 64 KiB. At 64 KiB the automatic rates
were within 3.2% of handwritten SIMD. JavaScriptCore's 1 MiB
intersection trailed the handwritten version by 12%. The paired
processes recorded background Docker and VM activity.
[Raw M4 Max samples](map-results/arm64)

Set `AS_SIMD_BITMAP_SUITE=bitmap-map-count` for both the build and
the timing commands above and use `build/bitmap-map-count/results/$arch`
as the receipt directory. `fused` forwards the result with scalar
counts, and `auto` uses the architecture's selected schedule.
ARM64 V8, JavaScriptCore, and Wago enable the rewrite at `-O3`.
Set `AS_SIMD_MAP_BIT_COUNTS=0` to isolate the previous optimizer.

### Defer widening until the bitmap batch is flushed

The ARM64 Wago profile uses four byte accumulators in the fused map
and count loop. Each accumulator can receive at most 31 vectors
before the flush, so a lane holds at most 248. The loop widens each
accumulator once at the end of those 124 vectors.

On M4 Max at 1 MiB, Wago measured the following input rates in MiB/s.

| Kernel | Plain SIMD | Handwritten SIMD | Prior transform | Byte accumulators |
| --- | ---: | ---: | ---: | ---: |
| Intersection | 11,830 | 23,329 | 23,586 | **24,938** |
| Union | 11,062 | 23,600 | 23,448 | **24,604** |
| XOR | 11,790 | 23,135 | 23,446 | **24,425** |

Wago gained **4.2–5.7%** over the prior transform. The gains held in
both module orders. A separate variant entered the grouped loop at
64 bytes and improved the JavaScriptCore kernels by 10–23% at that
size. V8 lost up to 7% at 1 KiB with that entry threshold. The shorter
entry and the JavaScript byte accumulators remain opt-in. The
AC-powered capture recorded Docker and VM activity.
[Raw samples](map-byte-results/arm64).

Use `AS_SIMD_BITMAP_SUITE=bitmap-map-count-byte` with the build and
measurement commands above. The archived sizes use
`AS_SIMD_BITMAP_BYTES='64 1024 1048576'`. Set
`AS_SIMD_MAP_BYTE_POPCOUNT=0` to restore widening on each vector, or
`1` to try byte accumulators in an already-batched map-and-count loop.
`AS_SIMD_MAP_SHORT_POPCOUNT=1` tries the earlier entry.

### Ryzen 7 7800X3D

At 1 MiB, each cell gives plain SIMD, handwritten SIMD, and the
selected automatic schedule in MiB/s of input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Intersection and count | 10,820 / 14,975 / **22,046** | 10,461 / 13,899 / **22,525** | 8,765 / 14,028 / **15,539** |
| Union and count | 10,888 / 15,076 / **22,023** | 10,281 / 13,502 / **22,611** | 8,555 / 13,915 / **15,523** |
| XOR and count | 10,987 / 15,169 / **22,156** | 10,273 / 13,724 / **22,300** | 8,293 / 14,009 / **15,343** |

The selected schedules reached **1.77–2.20×** plain SIMD and
**1.09–1.67×** handwritten SIMD at 1 MiB. At 64 KiB they reached
**1.78–2.13×** plain SIMD. V8 and JavaScriptCore use the compact fused loop
for population counts. Wago uses the four-block schedule. All three
activate at `-O3` and match the timed Wasm byte for byte.
[Ryzen map and reduction samples](map-results/x64)

## Fuse bitmap writes and counts with SIMD disabled

The scalar transform recognizes the same AssemblyScript source and
forwards both computed 64-bit words into independent population count
accumulators. It can also forward a byte mask or count the output of
a fused chain of maps. Range and alias guards retain the original
execution order for unsafe inputs. The compiler preserves observable
vector scratch and omits writes when it proves the scratch value is dead.

At 1 MiB on M4 Max, each cell gives plain SIMD, the direct scalar
polyfill, handwritten fused scalar, and automatic fused scalar in MiB/s
of input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Intersection and count | 14,966 / 144 / 18,447 / **18,023** | 14,981 / 169 / 19,653 / **19,969** | 11,609 / 115 / 12,935 / **9,969** |
| Union and count | 15,082 / 146 / 18,068 / **17,947** | 14,600 / 171 / 20,030 / **20,698** | 11,022 / 115 / 12,796 / **9,960** |
| XOR and count | 14,969 / 145 / 18,290 / **17,840** | 15,191 / 170 / 20,153 / **20,721** | 11,539 / 115 / 12,858 / **10,036** |

The existing optimized scalar polyfill ran at 547–556 MiB/s on V8,
600–644 MiB/s on JavaScriptCore, and 383–389 MiB/s on Wago. The
automatic fused scalar path came within 2.5% of handwritten scalar
on V8 and was 1.6–3.3% faster on JavaScriptCore. It trailed handwritten
scalar by 22–23% on Wago. Native SIMD with automatic fusion remains
the fastest of the measured versions on all three engines.

The default scalar build matches the timed private-scratch artifact
byte for byte on ARM64. V8 and Wago used a separate paired scratch
capture, where removing dead scratch writes improved throughput by
14–15% and 8–11% at 1 MiB, respectively. JavaScriptCore improved by
2.20–2.23× in its paired capture.
[Full profile samples](map-word-results/arm64) and [scratch comparison samples](map-word-scratch-results/arm64).

Export `AS_SIMD_BITMAP_SUITE=bitmap-map-count-word` for the build and
measurement commands above. Use `word-map-scratch` for the paired V8
and Wago scratch comparison. Each suite writes receipts in its own
`build/$AS_SIMD_BITMAP_SUITE/results/$arch` directory. The build
checks overlap, out-of-bounds traps, masks, and live scratch. Set
`AS_SIMD_WORD_MAP_BIT_COUNTS=0` to disable scalar count fusion, or
`AS_SIMD_WORD_SCRATCH=0` to retain scratch writes.

### Ryzen scalar map-and-count

At 1 MiB the automatic fused scalar experiment reached
12,957–13,002 MiB/s on V8, 15,305–15,348 on JavaScriptCore, and
5,932–5,940 on Wago. The direct polyfill ran at 92–118 MiB/s.
Handwritten scalar fusion led the automatic version on all three
runtimes, reaching 14,912–15,069 MiB/s on V8, 17,827–17,961 on
JavaScriptCore, and 10,220–10,233 on Wago. Wago's automatic fusion
also trailed handwritten scalar with separate map and count passes.
The measured automatic build retains scratch writes. AMD64 keeps
scalar map fusion opt-in with `AS_SIMD_WORD_MAP_BIT_COUNTS=1`.
[Ryzen map and count samples](map-word-results/x64)

## Count bits in 32-bit lanes without Wasm SIMD

Two widening sums after `i8x16.popcnt` count the bits in each four-byte
group. The transform can use a scalar population count for each group.
The count and sum values fit equally well in signed and unsigned lanes.
The rewrite keeps the intermediate values available to explicit scratch
readers. It also tries to keep the input in two word locals when the
caller updates the vector before counting.

At 1 MiB on M4 Max, each cell gives plain SIMD, the direct polyfill,
promoted word locals, handwritten scalar, and automatic fusion in MiB/s
of input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Cardinality | 55,814 / 144 / 4,411 / 16,629 / **16,558** | 49,920 / 165 / 3,841 / 16,046 / **16,149** | 18,436 / 113 / 2,273 / 11,367 / **11,404** |
| Intersection | 36,363 / 96 / 4,043 / 12,976 / **12,945** | 33,843 / 109 / 3,515 / 13,655 / **13,671** | 20,310 / 77 / 2,217 / 9,883 / **9,747** |
| Hamming distance | 35,686 / 95 / 3,901 / 12,947 / **12,551** | 34,021 / 114 / 3,462 / 13,513 / **13,531** | 20,150 / 79 / 2,225 / 9,864 / **9,730** |

The scalar fusion was **3.20–5.02×** as fast as the same word-local
control and within **3.1%** of handwritten scalar across the three
runtimes. Plain SIMD remained fastest. Keeping the input boxed in the
initial trial masked most of the arithmetic gain.
The recorded batch ran on AC power with background VM activity.
[M4 Max samples](grouped-results/arm64).

The build compares plain SIMD, the boxed polyfill, promoted word locals
with the original arithmetic, handwritten scalar, and automatic fusion.
It verifies that both promoted versions allocate no vector objects in
the measured loops and checks output against a scalar reference, including
overlapping ranges, traps, and live scratch.

Export `AS_SIMD_BITMAP_SUITE=word-grouped-popcount` for the build and
measurement commands above. Set `AS_SIMD_BITMAP_BYTES=1048576` to capture
only 1 MiB and pass `build/word-grouped-popcount/results/$arch` to the
reporter. V8, JavaScriptCore, and Wago enable the 32-bit fusion at
`-O3` in SIMD-free ARM64 and AMD64 builds. Set
`AS_SIMD_WORD_PAIRWISE_POPCOUNT=0` to turn it off, `1` to enable
both widths, or `split` to select just word local promotion.

On Ryzen at 1 MiB, automatic 32-bit fusion reached **12,575–15,874 MiB/s**
on V8, **12,298–15,645** on JavaScriptCore, and **8,947–10,337** on Wago.
Across both sizes it was **5.0–5.9×** as fast as the allocation-free
control and within **1.1%** of handwritten scalar. At 1 MiB it beat
plain SIMD on JavaScriptCore by 11–24%, tracked plain SIMD on Wago,
and trailed plain SIMD on V8. The selected defaults reproduce the timed
modules.
[Ryzen samples at 64 KiB and 1 MiB](grouped-results/x64)

## Count bits in 64-bit lanes without Wasm SIMD

The same transform can now follow adjacent named intermediate counts.
For the bitmap kernels in `simd.ts`, it recognizes the final 32-bit shift,
add, and mask, then computes the population count of each input word.
The build checks that the three loops each use two `i64.popcnt` operations
and have no vector allocations. It also checks that signed widening and
named intermediate counts compile to the same function as the nested
32-bit version.

At 1 MiB on M4 Max, each cell gives plain SIMD, handwritten scalar, and
automatic scalar in MiB/s of input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Cardinality | 39,708 / 27,399 / **28,308** | 39,113 / 28,548 / **28,633** | 20,570 / 15,835 / **15,835** |
| Intersection | 34,512 / 19,293 / **19,122** | 29,674 / 22,908 / **22,954** | 17,548 / 13,770 / **13,575** |
| Hamming distance | 34,019 / 18,941 / **19,089** | 29,643 / 22,762 / **22,982** | 17,391 / 13,825 / **13,541** |

The automatic build ranged from 2.1% below to 3.3% above handwritten
scalar. The previous boxed profile ran at 48–86 MiB/s. Plain SIMD
remained faster. The M4 ran on AC power with background VM activity.
Use `AS_SIMD_BITMAP_SUITE=word-wide-popcount` with the commands above.
The 64-bit fusion is automatic at `-O3` on ARM64 and AMD64 for V8,
JavaScriptCore, and Wago.
[M4 Max samples](wide-results/arm64).

On Ryzen at 1 MiB, the SIMD-free build reached these rates in MiB/s.
Ratios compare with plain AssemblyScript SIMD using the same input.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Cardinality | 29,158 (2.11×) | 25,787 (2.54×) | 17,783 (2.00×) |
| Intersection | 19,307 (1.58×) | 17,666 (1.94×) | 12,962 (1.45×) |
| Hamming distance | 19,418 (1.58×) | 17,964 (1.96×) | 12,874 (1.44×) |

V8 and JavaScriptCore stayed within 1% of handwritten SWAR on
cardinality and beat it by up to 10% on Hamming distance. Wago matched
handwritten cardinality and was 7–8% slower on the two-input kernels.
The AMD64 defaults emit the measured modules exactly. Set
`AS_SIMD_WORD_PAIRWISE_POPCOUNT=32` to keep only 32-bit fusion.
[Ryzen raw samples](../results/ryzen-schedules/word-wide-popcount).

### Shorter lifetimes for two-input counts

The experimental `AS_SIMD_EARLY_BIT_COUNTS=1` schedule combines the two
low source words before the high-word load and store. The compiler can
keep one combined word live across the store. The schedule applies only
when the original low-word locals have no other readers. It keeps the
order of loads and stores, including the high-first destination check.

Set `AS_SIMD_BITMAP_SUITE=word-wide-popcount-schedule` for the build and
measurement commands above. The control is the existing allocation-free
wide SWAR path. The build checks overlap, writes before traps, and live
scratch, and the report reads `build/word-wide-popcount-schedule/results/$arch`.
