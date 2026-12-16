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
