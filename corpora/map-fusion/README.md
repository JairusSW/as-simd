# Fusing two pointwise SIMD passes

These AssemblyScript kernels apply a saturated adjustment followed by a
limit, a luma adjustment followed by a threshold, and a floating-point
gain followed by a bias. The original code writes a complete intermediate
buffer and then updates it in place. The transform passes each intermediate
vector directly from the first calculation to the second. Floating-point
multiply and add retain their original rounding steps.

The pass recognizes adjacent counted loops with the same destination and
trip count. It matches pointwise expressions containing one vector load
per pass. It checks both complete spans in private Wasm32 memory and keeps
the original loops when a span can trap or a forward overlap can change
later inputs. Fewer than eight vectors use the original path. Set
`AS_SIMD_MAP_FUSION=0` to isolate the rule.

The build compares full memory contents and return values for disjoint,
in-place, and overlapping buffers, including exact boundaries and
traps after partial writes. A second fixture checks the loop indices and
offsets that remain live after the pair.

## Throughput

MiB/s of input at 64 KiB. Each result combines both module orders. The
same deterministic payload supplies bytes to each kernel.

| Host and engine | PCM adjustment and limit | Luma adjustment and threshold | Float gain and bias |
| --- | ---: | ---: | ---: |
| Ryzen V8 | 16,469 → 23,583 | 14,092 → 21,064 | 15,366 → 23,565 |
| Ryzen JavaScriptCore | 17,914 → 51,632 | 16,317 → 39,695 | 17,484 → 48,314 |
| Ryzen Wago | 12,732 → 28,882 | 11,627 → 23,355 | 12,552 → 26,970 |
| M4 V8 | 25,959 → 52,550 | 25,488 → 57,443 | 25,232 → 46,161 |
| M4 JavaScriptCore | 28,235 → 101,693 | 28,193 → 105,150 | 27,991 → 103,116 |
| M4 Wago | 16,704 → 31,304 | 16,773 → 31,308 | 16,824 → 31,526 |

Each arrow compares plain SIMD with automatic fusion. At 1 MiB, the
automatic build was 1.52–1.56× plain SIMD in Ryzen V8, 2.21–2.66× in
Ryzen JavaScriptCore, and 2.10–2.31× in Ryzen Wago. In the 64-byte V8
cases, the ARM64 float pipeline was 6% slower than the transform control.
The guard skipped fusion at that size.
[Ryzen V8](../results/x64-map-fusion-node-plain-forward-65536.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-fusion-bun-plain-forward-65536.jsonl),
[Ryzen Wago](../results/x64-map-fusion-wago-forward-65536.jsonl),
[M4 V8](../results/arm64-map-fusion-node-plain-forward-65536.jsonl),
[M4 JavaScriptCore](../results/arm64-map-fusion-bun-plain-forward-65536.jsonl),
[M4 Wago](../results/arm64-map-fusion-wago-forward-65536.jsonl).

Against the explicitly four-vector handwritten loop, automatic throughput
on Ryzen was 0.96–1.02× across the three engines and both large sizes.
On M4 at 64 KiB it was 1.00–1.01× on V8, 1.04–1.05× on JavaScriptCore,
and 1.02–1.04× on Wago. At 1 MiB on M4, JavaScriptCore PCM lost 6%
and gain plus bias gained 14%. [Ryzen V8](../results/x64-map-fusion-node-hand4-forward-65536.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-fusion-bun-hand4-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-fusion-wago4-forward-1048576.jsonl),
[M4 V8](../results/arm64-map-fusion-node-hand4-forward-65536.jsonl),
[M4 JavaScriptCore](../results/arm64-map-fusion-bun-hand4-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-fusion-wago4-forward-65536.jsonl).

## Reproduce

Use AssemblyScript 0.28.20, the pinned Twitter fixture from the
[corpus setup](../README.md#build-the-24-standalone-programs), and the
[Wago stream runner](../stream-order#reproduce) built at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=x64
for engine in v8 jsc wago; do
  sh corpora/map-fusion/build.sh "$arch-$engine"
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: pointwise map fusion' -- \
  sh corpora/map-fusion/measure.sh "$arch" build/twitter.min.json \
    build/map-fusion/results "$WAGO_STREAM_RUNNER" 64 1024 65536 1048576
python3 ~/benchmark-lock.py --wait --owner 'as-simd: handwritten four-vector maps' -- \
  env AS_SIMD_MAP_HAND4=1 sh corpora/map-fusion/measure.sh "$arch" build/twitter.min.json \
    build/map-fusion/results "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/map-fusion/report.mjs build/twitter.min.json build/map-fusion/results
```

Set `arch=arm64` on Apple Silicon. The reporter verifies the input and
module digests before calculating the rates from the raw samples.
