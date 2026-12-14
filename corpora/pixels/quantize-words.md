# Float quantization without Wasm SIMD

The word transform recognizes FP32 saturating conversions feeding a
pixel or PCM narrow. It converts each scalar float directly to its
destination integer code, then inserts that code into a 64-bit word.
Each store publishes two packed words. Ordinary AssemblyScript SIMD
source can use this lowering on a runtime without Wasm SIMD.

The transform can absorb float clamps whose endpoints match the
integer destination. It preserves the rounding operation and the
signed interpretation of integer input bits during narrowing.
An unsigned halfword pack can set the sign bit. The subsequent byte
narrow reads that halfword as negative. The transform requires a
proven byte ceiling before removing the unsigned intermediate pack.

## Apple M4 Max results

Rates are input MiB/s for the 1 MiB audio-range fixture. The control
and automatic columns come from the same paired comparison with Wasm
SIMD disabled. The control uses the transform with only this rewrite
disabled. Plain SIMD, the unoptimized polyfill, and handwritten
scalar code each have separate pairs with the automatic module.

| Kernel | Engine | SIMD-free control | Automatic | vs. control | vs. handwritten scalar |
| --- | --- | ---: | ---: | ---: | ---: |
| PCM16 | V8 | 3,933 | 7,541 | 1.92× | 0.95× |
| PCM16 | JavaScriptCore | 5,657 | 11,665 | 2.06× | 0.99× |
| PCM16 | Wago | 2,768 | 6,545 | 2.36× | 1.00× |
| Luma bytes | V8 | 2,582 | 8,138 | 3.15× | 1.03× |
| Luma bytes | JavaScriptCore | 2,935 | 11,606 | 3.95× | 1.01× |
| Luma bytes | Wago | 1,779 | 7,191 | 4.04× | 1.00× |
| Depth words | V8 | 4,288 | 7,516 | 1.75× | 0.92× |
| Depth words | JavaScriptCore | 5,670 | 12,833 | 2.26× | 1.00× |
| Depth words | Wago | 2,547 | 7,200 | 2.83× | 0.99× |

The first implementation loaded packed integers and reinterpreted
each lane as FP32. Direct scalar float loads recovered most of the
remaining gap to handwritten code. The final generated functions
have one float load per sample, with integer clamps before packing.
The unoptimized polyfill reaches 47–106 MiB/s across these 1 MiB cases.
Stock SIMD remains faster than the SIMD-free builds on all three
engines. The host used AC power, and the receipts record background work.

## Reproduce

```sh
sh corpora/pixels/quantize-words.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: scalar-word quantizers' -- \
  sh corpora/pixels/quantize-words.sh measure
node corpora/map-fanout/report-packed-fingerprint.mjs --quantize-words
```

The oracle uses raw minimums, maximums, subnormals, infinities, NaNs,
ties, and unaligned overlapping spans. The optimized SIMD-free stores
also match native SIMD on partial traps. The build validates the
polyfill, control, handwritten, and automatic modules with Wasm SIMD
disabled.
The [ARM64 capture](quantize-words-arm64.tar.gz) includes all six Wasm
profiles, the paired samples at 64 KiB and 1 MiB, and the initial
packed-load screening results. The report verifies the input and
module hashes, runtime and profile order, alignment, sample counts,
and Wago revision.
