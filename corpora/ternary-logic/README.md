# Ternary SIMD Boolean synthesis

The transform recognizes bitwise expressions over three vector values.
It evaluates the expression on all eight Boolean input assignments and
selects the least-cost equivalent recipe in a bounded search. The search
uses AND, AND-NOT, OR, XOR, NOT, and bit selection. It prices bit
selection at one operation on ARM64 and three on AMD64, where it takes
several Boolean instructions. Stable loads and local assignments retain
their original effects even when a recipe drops an input.

The four kernels apply consensus, disagreement, unanimity, or a priority
mask to a previous frame or bit plane. The automatic, stock, and matched
control builds use the same AssemblyScript. The handwritten build
expresses the shorter formulas directly.

| Kernel | Stock SIMD Boolean ops per vector | ARM64 Wasm ops | AMD64 Wasm ops |
|---|---:|---:|---:|
| Consensus | 5 | 2 | 4 |
| Disagreement | 5 | 3 | 3 |
| Unanimity | 6 | 4 | 4 |
| Masked agreement | 3 | 2 | 2 |

The build checks the truth tables, the emitted operation counts, and
results against a scalar per-bit oracle. The oracle covers unaligned
buffers, exact and shifted aliasing, zero blocks, and writes before a
memory trap. A separate Wasm fixture verifies that a load still traps
when its input is absent from the simplified result.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/ternary-logic/run.sh build "$arch"
atock -t bench -d 'as-simd: ternary Boolean synthesis' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/ternary-logic/run.sh measure "$arch"
node corpora/ternary-logic/report.mjs "build/ternary-logic/$arch/results"
```

For AMD64, cross-build with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0`.
Stage the modules, payload, Wago runner, and measurement scripts on the
AMD64 host. The comparisons use paired module orders on all three
engines at 64 KiB and 1 MiB.

## M4 Max

These ranges cover the four kernels at 1 MiB. Throughput is from the
direct pairs against stock SIMD.

| Engine | Optimized MiB/s | vs. stock SIMD | vs. matched transform | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 25,949–26,516 | 1.00–1.02× | 1.02–1.05× | 0.99–1.01× |
| JavaScriptCore | 26,439–27,891 | 0.99–1.01× | 0.98–1.00× | 1.00× |
| Wago | 19,965–22,679 | 1.16–1.29× | 1.00–1.18× | 1.07–1.18× |

The consensus loop gained 17–18% over the matched Wago profile across
both buffer sizes. [M4 report](results/arm64.md) ·
[M4 raw samples](results/arm64-samples.tar.gz).
