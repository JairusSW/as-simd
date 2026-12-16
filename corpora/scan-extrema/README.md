# Grouped threshold scans

The three kernels find a control byte below 32, a signed PCM16 sample
at or below −30000, or an unsigned 32-bit counter above `0xa0000000`.
Each reports the byte offset or the input length. They use ordinary
AssemblyScript SIMD instructions.

The control groups four SIMD comparisons and ORs their masks. The
experimental schedules use a balanced tree of three lane-wise min/max
operations, then compare once. One checks the resulting lane bitmask
and the other uses `v128.any_true`. Both let the source loop locate the
first hit within a candidate group, handle the tail, and preserve traps.
The handwritten baseline uses the same min/max trick with an any-bit test.

The checker visits every match position across the prefix, groups and
tail. It tests values next to the threshold, unaligned input, a hit
before a later out-of-bounds load, and the corresponding no-hit trap.
The timed fixture contains no hits and measures complete input spans.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/scan-extrema/run.sh build "$arch"
atock -t bench -d 'as-simd: grouped threshold scans' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/scan-extrema/run.sh measure "$arch"
out="build/scan-extrema/$arch"
node corpora/scan-extrema/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_GROUP_SCANS=1` to enable scan grouping and
`AS_SIMD_SCAN_EXTREMA=1` or `any` to select a threshold schedule. The
matched control uses `AS_SIMD_SCAN_EXTREMA=0`. To cross-build the AMD64
Wago runner, set `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` for the build
command, then stage the compiled Wasm, runner, input and measurement
scripts on the target machine.
