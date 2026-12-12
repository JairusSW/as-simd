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
