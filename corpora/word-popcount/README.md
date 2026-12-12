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
