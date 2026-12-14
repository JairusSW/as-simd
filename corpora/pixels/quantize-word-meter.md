# SIMD-free quantization with forwarded meter counts

The source uses a SIMD loop to quantize FP32 input and a separate SIMD
loop to count white luma bytes or PCM16 magnitudes of at least 32767.
Without Wasm SIMD, the transform can feed the saturated output words
directly to the count loop's predicate. The optimizer recognizes
32-byte and 64-byte input groups that each produce 16 output bytes.

The fused loop keeps one count per lane in a GP word. A group
contributes at most two hits per lane. After 64 groups, each byte bin
holds at most 128 hits, so the packed adds cannot carry across lanes.
The horizontal reduction widens byte bins before summing them.
The `pair` experiment reduces the bins after each output vector,
and `popcnt` counts each of the two predicate words separately.

The fast path checks both spans and allows in-place quantization and
backward overlap. Forward overlaps that could overwrite a later input
and unchecked spans use the original loop order.

## Apple M4 Max results

Rates are input MiB/s at 1 MiB. The control uses the same SIMD-free
quantizer and counts in a second pass. The automatic build forwards
the packed words and accumulates lane counts in batches. Comparisons
use paired runs in both profile orders.

| Kernel | Engine | Separate SIMD-free passes | Fused SIMD-free | Speedup | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| PCM16 meter | V8 | 4,564 | 6,255 | 1.37× | 1.01× |
| PCM16 meter | JavaScriptCore | 6,263 | 8,111 | 1.29× | 1.04× |
| PCM16 meter | Wago | 4,230 | 5,433 | 1.28× | 1.01× |
| Luma meter | V8 | 7,084 | 7,837 | 1.11× | 0.99× |
| Luma meter | JavaScriptCore | 8,992 | 9,292 | 1.03× | 1.02× |
| Luma meter | Wago | 4,685 | 6,545 | 1.40× | 1.04× |

Batching improved Wago over fused per-word popcount by 6–7% at 1 MiB.
V8 and JavaScriptCore saw smaller, mixed differences between the
fused counting schedules. Native Wasm SIMD still leads both kernels.
The handwritten baseline isolates its cold fallback to fit the pinned
Wago compiler's GP register budget. Timing ran on AC power with
background activity recorded in the sample receipts.

## Reproduce

```sh
sh corpora/pixels/quantize-words.sh build meter
python3 ~/benchmark-lock.py --wait --owner 'as-simd: SIMD-free packed metering' -- \
  sh corpora/pixels/quantize-words.sh measure meter
node corpora/map-fanout/report-packed-fingerprint.mjs --word-meter
```

The oracle checks raw binary32 inputs, full bins, partial batches,
unaligned and overlapping spans, and the memory state after traps.
Wago checks each profile against native output and meter counts on the
same special-value input before timing the finite fixture.
The [ARM64 capture](quantize-word-meter-arm64.tar.gz) includes the
Wasm modules, raw samples, and summaries at 64 KiB and 1 MiB. The
report checks module and fixture hashes, profile order, alignment,
sample counts, and the pinned Wago revision.
