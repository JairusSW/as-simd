# Ordered bitmap stores and population counts

The three AssemblyScript kernels write an intersection, difference, or
union bit plane and count the output bits in the same loop. The
transform reuses each vector from its store and batches its counts
across iterations. All three schedules load both inputs before the
corresponding full-width store and keep the original iteration order.
Calls that may trap use the original loop, preserving the writes
that precede the trap.

The control uses the same AssemblyScript and disables the new pass.
The handwritten implementation keeps four SIMD byte accumulators
and flushes every 124 vectors. The checker verifies output bytes and
counts independently, including forward and backward overlap, batch
tails, and traps on either input or the destination.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/population-stores/run.sh build "$arch"
atock -t bench -d 'as-simd: bitmap stores and counts' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/population-stores/run.sh measure "$arch"
out="build/population-stores/$arch"
node corpora/population-stores/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_POPULATION_STORES=simd`, `gp`, or `mixed` to
force a schedule. GP counts still use SIMD loads, Boolean arithmetic,
and stores. For AMD64, cross-build the Wago runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and stage the compiled Wasm,
input, runner, and measurement scripts. The reported rate counts one
input plane's bytes.
