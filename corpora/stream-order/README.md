# Grouping SIMD calculations before stores

The transform can schedule four or eight independent vector results before their corresponding stores. It recognizes a counted loop with 16-byte advancing cursors, one vector output per iteration and a side-effect-free vector expression. A single guard verifies bounds for the complete source and destination spans. It permits the destination to start before each source, or after the end of a disjoint source. The ordinary loop handles possible read-after-write dependencies, trapping spans and the remainder. Shared memories retain their original access order.

## Ryzen measurements

At 64 KiB, grouping four PCM operations at a time gave these paired rates in MiB/s. The control is the existing architecture- and engine-selected transform. Each JS row combines medians from two fresh processes with opposite module orders. Wago also checked the generated results against the plain SIMD build.

| Runtime | PCM mix control | PCM mix grouped | PCM residual control | PCM residual grouped |
| --- | ---: | ---: | ---: | ---: |
| V8 | 38,383 | 40,936 | 38,791 | 40,964 |
| JavaScriptCore | 37,987 | 41,390 | 39,696 | 43,018 |
| Wago | 24,963 | 25,136 | 26,157 | 26,215 |

The four-vector schedule lost 7% on horizontal maximum in V8 and 3% in JavaScriptCore. On the two PCM loops the selective build gained 5–9% at 64 KiB on V8 and JavaScriptCore. It lost 5–7% at 1 KiB and gained 1–2% at 1 MiB. Concurrent Rust compilation appeared in the Ryzen JS snapshots. The rule stays opt-in. [V8 four-vector](../results/grouped-stores-x64-4-node-forward.jsonl), [JavaScriptCore four-vector](../results/grouped-stores-x64-4-bun-forward.jsonl), [Wago](../results/grouped-stores-x64-wago-forward.jsonl), [V8 size sweep](../results/grouped-stores-x64-i16-pair-node-forward-1024.jsonl), [JavaScriptCore size sweep](../results/grouped-stores-x64-i16-pair-bun-forward-1048576.jsonl).

## M4 Max measurements

At 64 KiB, the geometric means across all thirteen buffer loops were 0.87× with four vectors and 0.88× with eight in V8. JavaScriptCore measured 1.01× with four vectors and 0.75× with eight. V8 PCM mix fell from 49,907 to 30,577 MiB/s at four vectors. JavaScriptCore PCM mix fell from 66,134 to 33,741 MiB/s at eight. The M4 ran on battery with background VM, Node and indexing activity. [V8 four-vector](../results/grouped-stores-arm64-4-node-forward.jsonl), [V8 eight-vector](../results/grouped-stores-arm64-8-node-forward.jsonl), [JavaScriptCore four-vector](../results/grouped-stores-arm64-4-bun-forward.jsonl), [JavaScriptCore eight-vector](../results/grouped-stores-arm64-8-bun-forward.jsonl).

## Reproduce

From the repository root, use the [pinned compiler and payload](../README.md#build-the-24-standalone-programs). Set `AS_SIMD_GROUPED_STORES=4` or `8` to test general grouping. The `i16-pair` setting selects four-way grouping for direct signed saturating additions and subtractions of two 16-bit vectors.

```sh
npm run build:transform
sh corpora/stream-order/build-auto.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: grouped stores' -- \
  sh corpora/stream-order/measure-auto.sh x64 build/twitter.min.json
node corpora/stream-order/report-auto.mjs x64 build/twitter.min.json build/corpora/stream-order/results
```

Use `arm64` as the target on Apple Silicon. For the selective size sweep, pass the output directory, input length, bytes per round and `i16-pair` as additional arguments to `measure-auto.sh`. The capture used 4 MiB per round at 64 bytes and 16 MiB per round at 1 KiB, 64 KiB and 1 MiB.

For Wago, copy `wago.go` into a temporary Go module and require `github.com/wago-org/wago@v0.0.0` with a replacement pointing to the Wago checkout. The capture used revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Build with `go build -mod=mod -o stream-order-wago .`. The runner takes the Wasm directory, payload, mode and Wago revision. Use `check` for correctness only and run `forward` and `reverse` under the host lock. Save the output as `grouped-stores-x64-wago-forward.jsonl` and `grouped-stores-x64-wago-reverse.jsonl` for the verifier.
