# Standalone bitmap population reductions

These AssemblyScript kernels count cardinality, Hamming distance, and
masked intersection cardinality. They use ordinary SIMD loads and
count each 64-bit lane. The transform recognizes the scalar total
and groups the read-only loop when it can prove the full input spans.

The SIMD schedule keeps four byte-count accumulators and widens after
31 updates per accumulator. A byte can hold at most 248 before the
flush. The GP schedule counts packed 64-bit words with two independent
totals. The mixed schedule alternates the two on consecutive vectors.
The original loop handles the tail and any span that may trap.

The paired control disables the new scheduling pass. The handwritten
baseline uses direct GP word loads and scalar population counts.
The checker uses an independent byte oracle and covers zero blocks,
unaligned spans, overlap between inputs, group boundaries, and traps.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/population-stream/run.sh build "$arch"
atock -t bench -d 'as-simd: standalone bitmap population counts' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/population-stream/run.sh measure "$arch"
out="build/population-stream/$arch"
node corpora/population-stream/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_POPULATION_STREAM=simd`, `gp`, or `mixed` to force
a schedule. Set it to `0` to isolate the pass. For AMD64, cross-build
the Wago runner with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and
stage the compiled Wasm, input, runner, and measurement scripts
on the target. Throughput uses the length of one input stream.
