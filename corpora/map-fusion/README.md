# Fusing pointwise SIMD passes

These AssemblyScript kernels apply a saturated adjustment followed by a
limit, a luma adjustment followed by a threshold, and a floating-point
gain followed by a bias. The original code writes a complete intermediate
buffer and then updates it in place. The transform passes each intermediate
vector directly from the first calculation to the second. Floating-point
multiply and add retain their original rounding steps.

The pass recognizes adjacent counted loops with the same destination and
trip count. It matches pointwise expressions containing up to two vector
loads per pass. It checks complete spans in private Wasm32 memory and
keeps the original loops when an access could trap or fusion could change
what an overlapping input reads. Fewer than eight vectors use the original path. Set
`AS_SIMD_MAP_FUSION=0` to isolate the rule.

The build compares full memory contents and return values for disjoint,
in-place, and overlapping buffers, including exact boundaries and
traps after partial writes. A second fixture checks the loop indices and
offsets that remain live after the pair.

## Three- and four-pass pipelines

The chain suite fuses PCM mixing, attenuation and clipping, luma
adjustment, blending and thresholding, and floating-point blending, bias
and clipping. The luma pipeline reads its second image during blending.
That image must be disjoint from the destination for fusion to take effect
because the original blending pass runs after the first pass has written
the complete destination. The live-variable fixture checks the final
indices and offsets and compares partial writes when that second input
crosses a memory boundary.

At 1 MiB, each arrow shows plain SIMD → automatic fusion in MiB/s of input.
Both module orders contribute to each result.

| Host and engine | PCM mix | Luma mask | Float blend |
| --- | ---: | ---: | ---: |
| Ryzen V8 | 8,507 → 31,016 | 9,644 → 26,785 | 5,543 → 8,008 |
| Ryzen JavaScriptCore | 8,617 → 25,434 | 11,376 → 28,685 | 6,678 → 8,156 |
| Ryzen Wago | 5,839 → 22,425 | 7,757 → 19,555 | 4,646 → 9,124 |
| M4 V8 | 10,957 → 34,954 | 15,236 → 36,883 | 10,876 → 27,455 |
| M4 JavaScriptCore | 12,208 → 36,676 | 15,435 → 36,671 | 12,739 → 37,446 |
| M4 Wago | 9,617 → 26,087 | 11,057 → 27,631 | 8,124 → 23,170 |

At 1 MiB, the new optimizer reached 2.11–2.52× the prior optimizer for
Ryzen PCM mix and 2.36–2.55× for Ryzen luma masking. Ryzen float blending
reached 1.22× plain SIMD in JavaScriptCore and 1.44× in V8. In separately
paired 1 MiB runs across both hosts, automatic fusion reached 0.98–1.60×
the handwritten four-vector schedule. The prior optimizer is pinned to
`50545724465e08c1a59f806867f41a6cb0099418`.
[Ryzen V8](../results/x64-map-chain-node-plain-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-chain-bun-plain-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-chain-wago-forward-1048576.jsonl),
[M4 V8](../results/arm64-map-chain-node-plain-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-map-chain-bun-plain-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-chain-wago-forward-1048576.jsonl).

## Nonnegative float clamps on x64

After fusion, the float blend adds a bias and then clamps each lane to
`[+0, 1]`. The x64 profile uses pseudo-minimum and pseudo-maximum with
the input as the first operand for this shape. For a general clamp to
`[+0, positive constant]`, adding positive zero after the clamp restores
strict signed-zero and quiet-NaN behavior. When the input comes from
adding a finite nonzero bias, the addition has already quieted NaNs and
cannot produce negative zero. The rewrite preserves numeric results and
the permitted NaN classes. NaN payload selection can differ.
[Wasm SIMD semantics](https://github.com/WebAssembly/simd/blob/main/proposals/simd/SIMD.md),
[Wasm numeric semantics](https://webassembly.github.io/spec/core/exec/numerics.html).

At 1 MiB on the Ryzen 7 7800X3D, each arrow compares throughput in
MiB/s from two opposite module orders. The JavaScript engines used a
separate process pair for each baseline. Wago measured plain SIMD and
the fusion control in the same interleaved batch.

| Engine | Plain SIMD → automatic | Fusion only → automatic | Handwritten → automatic |
| --- | ---: | ---: | ---: |
| V8 | 5,175 → 19,286 | 8,242 → 19,855 | 9,575 → 20,892 |
| JavaScriptCore | 6,307 → 19,700 | 8,278 → 20,343 | 21,265 → 21,470 |
| Wago | 4,758 → 16,534 | 9,142 → 16,534 | 14,737 → 16,653 |

From 64 KiB to 4 MiB, the clamp reached 3.69–3.87× plain SIMD in V8,
3.09–3.21× in JavaScriptCore, and about 3.46–3.48× in Wago. At 64 bytes
the fusion guard kept the separate loops. Throughput stayed within 2%
of plain SIMD in V8 and Wago and was about 5% lower in JavaScriptCore.
[V8 plain SIMD](../results/x64-map-clamp-node-plain-forward-1048576.jsonl),
[JavaScriptCore plain SIMD](../results/x64-map-clamp-bun-plain-forward-1048576.jsonl),
[Wago plain SIMD and fusion control](../results/x64-map-clamp-wago-forward-1048576.jsonl),
[V8 handwritten](../results/x64-map-clamp-node-hand4-forward-1048576.jsonl),
[JavaScriptCore handwritten](../results/x64-map-clamp-bun-hand4-forward-1048576.jsonl),
[Wago handwritten](../results/x64-map-clamp-wago4-forward-1048576.jsonl).

## Fusing a map with output statistics

The reduction fixtures mix PCM and report its peak, blend luma and sum the
output intensities, and blend and bias a float buffer before summing it.
The transform recognizes an adjacent counted reduction over the completed
destination. The accumulator starts with a constant vector and has one
load from that destination per iteration. The fused loop keeps the store
and feeds the computed vector directly into the accumulator, removing
the reload. It preserves the order of floating-point additions and
restores the final loop cursors. Alias-sensitive inputs and spans that
could trap use the original passes.

The portable, x64 and ARM64 profiles use a four-vector group and a tail loop. The grouped
schedule preserves the accumulator's dependencies, including all the
original rounding steps. Set `AS_SIMD_MAP_REDUCTION=0` to isolate the rule,
`1` to generate the regular fused loop, or `4` to generate the explicit
four-vector schedule. The build checks that the x64 and ARM64 defaults match
the measured four-vector binary and that the handwritten binary is
distinct from plain SIMD.

At 1 MiB on the AC-powered M4 Max, each arrow shows plain SIMD → automatic
in MiB/s. Background VM and desktop activity appeared in the host snapshots.

| Runtime | PCM mix and peak | Luma blend and sum | Float blend and sum |
| --- | ---: | ---: | ---: |
| V8 | 16,491 → 29,720 | 12,815 → 19,758 | 11,208 → 25,056 |
| JavaScriptCore | 16,628 → 29,780 | 16,641 → 29,860 | 12,147 → 24,497 |
| Wago | 14,076 → 26,337 | 11,972 → 23,982 | 8,749 → 22,987 |

At 1 MiB, the generated loop matched the four-vector handwritten
implementation within 3% in both JavaScript engines and reached
1.03–1.28× handwritten in Wago. At 64 bytes the original map and
reduction still run separately. The automatic float case there was
about 16% slower than the handwritten JavaScriptCore loop, which can
enter its fused loop at that size. [M4 V8](../results/arm64-map-reduction4-node-plain-forward-1048576.jsonl),
[M4 JavaScriptCore](../results/arm64-map-reduction4-bun-plain-forward-1048576.jsonl),
[M4 Wago](../results/arm64-map-reduction4-wago-forward-1048576.jsonl).

At 1 MiB on Ryzen, the same comparison gave these rates.

| Runtime | PCM mix and peak | Luma blend and sum | Float blend and sum |
| --- | ---: | ---: | ---: |
| V8 | 18,524 → 34,316 | 14,320 → 23,890 | 7,271 → 19,743 |
| JavaScriptCore | 15,342 → 33,786 | 11,552 → 17,737 | 8,821 → 19,944 |
| Wago | 11,936 → 22,412 | 8,850 → 13,390 | 6,803 → 16,549 |

At 1 MiB, automatic throughput was within 3% of handwritten or faster
across the nine Ryzen comparisons. Wago luma blending reached 1.42× plain
SIMD at 64 KiB and 1.51× at 1 MiB. At 64 bytes, JavaScriptCore was
6–11% slower than plain SIMD and stayed within about 3% of the prior
transform. [Ryzen V8](../results/x64-map-reduction4-node-plain-forward-1048576.jsonl),
[Ryzen JavaScriptCore](../results/x64-map-reduction4-bun-plain-forward-1048576.jsonl),
[Ryzen Wago](../results/x64-map-reduction4-wago-forward-1048576.jsonl).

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

For the chain suite, pass `chain` as the second argument to `build.sh`
and set `AS_SIMD_MAP_SUITE=chain` in both measurement commands. Use
`build/map-chain/results` as the results directory. The chain capture
also measures 4 MiB in both batches.

For the x64 float clamp comparison, use `clamp` as the second build
argument, `AS_SIMD_MAP_SUITE=clamp` in both measurement commands, and
`build/map-clamp/results` as the results directory. Add 4 MiB to both
batches. The fusion control uses `AS_SIMD_FLOAT_CLAMP=0`. The handwritten
module is an independent four-vector loop compiled without the transform.

Pass `reduction4` as the second build argument to compare plain SIMD,
the handwritten four-vector loop, the regular automatic fusion and the
automatic four-vector fusion. Set `AS_SIMD_MAP_SUITE=reduction4` for the
first measurement command and use `build/map-reduction4/results` as the
results directory. Run 64, 1024, 65536, 1048576 and 4194304 bytes in that
one batch.
