# Scheduling multi-input SIMD loops

This experiment compares four-, eight- and sixteen-block loop groups across the 24-program cohort. It also compares the original block counter with a group counter and an output-pointer stop test. The pointer version advances input cursors independently and preserves the order of every load and store. It falls back to the counted loop if the block count could traverse the entire memory32 address space.

On Ryzen, the wider and pointer-based schedules changed V8 and JavaScriptCore throughput across the complete cohort by less than 1% at 64 KiB and 1 MiB. In Wago at 64 KiB, the broad sixteen-block experiment gained 0.8% across the cohort and 2.5% across the six weakest multi-input loops. PCM mix and luma blend had the largest gains. Group counts and the pointer stop test did not produce comparable gains across the three engines. [V8](../results/hub-stream-cursors-factor16-node-forward-65536.jsonl), [JavaScriptCore](../results/hub-stream-cursors-factor16-bun-forward-65536.jsonl), [Wago](../results/hub-stream-cursors-wago-forward.jsonl).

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
