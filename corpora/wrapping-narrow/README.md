# Wrapping arithmetic at the original SIMD lane width

The optimizer recognizes two halves of a vector that were widened, processed, masked back to the original lane width and narrowed. The mask bounds each result before unsigned narrowing. That lets the transform evaluate wrapping additions, subtractions, bitwise operations and halfword multiplication at the original width. It retains the order of trapping loads and any live local assignments. Signed and unsigned widening can participate because only the lane's low bits survive. Set `AS_SIMD_WRAPPING_NARROW=0` to isolate the rule.

The source contains a wrapping PCM multiply and add, a reversible byte color predictor with a different bias in each half, and a multiply/XOR coefficient tag. Each has a handwritten version using operations at the original lane width. The build checks the emitted instructions, compares all five builds against an independent scalar oracle, and verifies overlapping outputs and partial writes on traps.

## Throughput

MiB/s of input at 64 KiB. Each number combines the median rates from processes with opposite module orders. The plain and automatic builds compile identical source. The handwritten column measures the handwritten narrow-lane source compiled with plain AssemblyScript. Its paired automatic rates are available in the dedicated hand receipts. Ryzen JS snapshots show background Rust compilation. The M4 ran on battery with VM and desktop activity.

| Runtime | Kernel | Plain SIMD | Automatic | Handwritten |
| --- | --- | ---: | ---: | ---: |
| Ryzen V8 | PCM affine | 9,923 | 28,512 | 24,371 |
| Ryzen V8 | Color predictor | 10,156 | 35,508 | 21,674 |
| Ryzen V8 | Coefficient tags | 10,228 | 35,759 | 24,141 |
| Ryzen JavaScriptCore | PCM affine | 14,992 | 38,429 | 26,947 |
| Ryzen JavaScriptCore | Color predictor | 15,671 | 37,861 | 26,409 |
| Ryzen JavaScriptCore | Coefficient tags | 15,258 | 37,661 | 26,555 |
| Ryzen Wago | PCM affine | 8,401 | 22,387 | 15,583 |
| Ryzen Wago | Color predictor | 9,087 | 22,536 | 16,205 |
| Ryzen Wago | Coefficient tags | 9,087 | 22,634 | 16,144 |
| M4 V8 | PCM affine | 19,825 | 46,541 | 48,905 |
| M4 V8 | Color predictor | 19,737 | 35,505 | 38,056 |
| M4 V8 | Coefficient tags | 14,985 | 37,906 | 40,209 |
| M4 JavaScriptCore | PCM affine | 29,208 | 47,409 | 47,824 |
| M4 JavaScriptCore | Color predictor | 20,031 | 47,456 | 47,830 |
| M4 JavaScriptCore | Coefficient tags | 19,831 | 47,720 | 47,693 |

On Ryzen at 1 MiB, the automatic code reached 2.71–3.37× plain SIMD in V8 and 2.22–2.35× in JavaScriptCore. At 16 MiB the ranges were 2.02–2.34× and 1.63–1.74×. At 64 KiB, compiling the handwritten source through the same transform brought it within about 5% of the automatic code on all five host and runtime combinations.

With the rule enabled and disabled, the x64 SIMD builds were byte-identical for the existing 24-program cohort, the utf-as transcoder and BLAKE3 adapters, and the Canada, CITM and Twitter json-as models.

[Ryzen V8](../results/wrapping-narrow-x64-plain-node-forward-65536.jsonl), [Ryzen JavaScriptCore](../results/wrapping-narrow-x64-plain-bun-forward-65536.jsonl), [Ryzen Wago](../results/wrapping-narrow-x64-wago-forward.jsonl), [M4 V8](../results/wrapping-narrow-arm64-plain-node-forward-65536.jsonl), [M4 JavaScriptCore](../results/wrapping-narrow-arm64-plain-bun-forward-65536.jsonl).

## Reproduce

Build from the repository root with the [pinned compiler and payload](../README.md#build-the-24-standalone-programs). Substitute `arm64` on the M4. Append the input size in bytes and `33554432` to the measure command for the larger Ryzen captures.

```sh
npm run build:transform
sh corpora/wrapping-narrow/build.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: wrapping SIMD narrowing' -- \
  sh corpora/wrapping-narrow/measure.sh x64 build/corpora/wrapping-narrow/x64 \
  build/twitter.min.json build/wrapping-narrow/results
node corpora/wrapping-narrow/report.mjs x64 build/twitter.min.json build/wrapping-narrow/results
```

For Wago, use the [stream benchmark runner](../stream-order#reproduce) with `wrapping-narrow` as the final argument. The pinned Wago revision is `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Save both orders as `wrapping-narrow-x64-wago-forward.jsonl` and `wrapping-narrow-x64-wago-reverse.jsonl`.
