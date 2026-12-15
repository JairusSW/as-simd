# Sliding-window fanout

The luma, PCM, and depth programs write a rendered stream and then
produce its three-sample lower and upper envelopes. All three buffers
are observable outputs. The three ordinary AssemblyScript loops use
unsigned byte, signed halfword, and signed word lanes respectively.

The transform can forward a rendered vector to as many as three
adjacent consumers. It keeps two adjacent vectors in registers and
shares the same shuffled inputs across both envelopes. A guard checks
the complete spans, disjoint output buffers, and producer inputs.
The final windows still use the caller's right-hand padding. The
original passes preserve writes and traps when the guard fails.

The ARM64 and x64 speed profiles for V8, JavaScriptCore, and Wago select
this schedule for two eligible consumers and at least 256 vectors.
Use `AS_SIMD_MAP_WINDOW_FANOUT=0` to disable multi-consumer forwarding.
The comparison includes stock AssemblyScript SIMD, the existing
single-consumer optimization with the same group width, and handwritten
SIMD with an eight-vector group. The experimental flag value `1` allows
three consumers.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/window-fanout/run.sh build "$arch"
atock -t bench -d 'as-simd: window fanout' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/window-fanout/run.sh measure "$arch"
node corpora/window-fanout/report.mjs "build/window-fanout/$arch/results"
```

For x64, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` when building the
runner on macOS, then stage the Wasm, runner, and input on the Ryzen host
with Node and Bun. The build verifies all profiles against an independent
lane oracle, including unaligned input, aliases between stages, tails,
and partial writes before a trap.

At 1 MiB, these paired runs gave the following automatic throughput in
MiB/s per input. The speedup ranges cover luma, PCM, and depth.

| Host and runtime | Luma | PCM | Depth | vs. stock SIMD |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 16,235 | 16,224 | 16,314 | 1.17–1.21× |
| M4 Max JavaScriptCore | 16,498 | 16,182 | 16,278 | 1.03–1.12× |
| M4 Max Wago | 14,144 | 13,879 | 13,709 | 2.08–2.12× |
| Ryzen 5950X V8 | 13,921 | 14,033 | 13,931 | 1.56–1.70× |
| Ryzen 5950X JavaScriptCore | 12,943 | 12,869 | 14,052 | 1.54–1.62× |
| Ryzen 5950X Wago | 6,539 | 6,226 | 6,616 | 3.23–3.25× |

On Ryzen at 64 KiB, the three Wago cases reached 4.20–4.26× stock
SIMD. At 1 MiB, the automatic to handwritten ratios were 0.98–1.04×
on JavaScriptCore, 0.98–1.05× on V8, and 0.99–1.03× on Wago across both
hosts. The fused path uses standard Wasm SIMD and runs without runtime plugins.
[M4 report](results/arm64-report.md) · [M4 samples](results/arm64-samples.tar.gz) ·
[Ryzen report](results/x64-report.md) · [Ryzen samples](results/x64-samples.tar.gz).
