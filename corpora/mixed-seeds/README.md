# Shared SIMD seeds for GP hash loops

The three AssemblyScript programs combine two 64-bit input streams
and apply a two-multiply hash finalizer to each lane. The stock build
uses SIMD throughout. The control alternates SIMD and GP iterations,
loading both inputs in SIMD and extracting their lanes independently.
The automatic build performs the seed arithmetic in SIMD first and
extracts just the two completed seed words. The handwritten build
expresses that schedule directly.

`AS_SIMD_MIXED_WORD_SEED=1` enables this lowering within the mixed
vector-memory schedule. The matcher accepts a closed tree over two
vector loads with bitwise operations, 64-bit add or subtract, and
constants. Local writes stay outside the seed. The build checks
the transfer counts and runs a scalar oracle across unaligned input,
overlap, and the writes before a memory trap.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/mixed-seeds/run.sh build "$arch"
atock -t bench -d 'as-simd: mixed SIMD seed comparisons' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/mixed-seeds/run.sh measure "$arch"
out="build/mixed-seeds/$arch"
node corpora/mixed-seeds/report.mjs "$out/results" "$out"
```

For AMD64, cross-build the runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and stage the Wasm, input,
runner, and benchmark scripts on the target before measuring.
Throughput counts the length of one input stream.

## M4 Max

At 1 MiB, the automatic builds halved the number of lane extractions
in the mixed loop. Rates use the direct stock SIMD pairs. Each speedup
uses a separate paired comparison.

| Runtime | MiB/s | vs. stock SIMD | vs. separate SIMD inputs | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 15,460–16,315 | 1.75–1.79× | 0.98–1.01× | 1.16–1.22× |
| JavaScriptCore | 15,262–16,016 | 1.44–1.47× | 1.05–1.08× | 1.00× |
| Wago | 13,385–13,818 | 1.42–1.44× | 1.10× | 1.07–1.08× |

[Per-kernel results](results/arm64.md) · [Raw samples](results/arm64-samples.tar.gz).
