# Guarded wide streaming maps for Wago

This experiment uses the ordinary AssemblyScript SIMD code in
[`applications/buffers.ts`](../applications/buffers.ts). It compares stock
SIMD, handwritten unrolled SIMD, the standard as-simd transform, and the
32-byte and 64-byte Wide schedules. The corpus covers PCM mix, residual and
magnitude, luma blend, horizontal morphology, bitmap difference and RAID parity.

The optimizer widens adjacent iterations of a single-store loop after proving
the complete read and write spans are in bounds and that an early load cannot
miss a preceding write. The original loop handles short buffers, unsafe
overlaps, trapping spans and the tail. Each eligible loop can include a tree of
lane-local SIMD operations and loads from multiple streams. Single-operation
loops use Wide's checked memory operations directly. Larger expressions keep
intermediate results in Wide's register carriers. A normal SIMD build has no
Wide imports.

```sh
atock -t build -- npm run build:transform
atock -t build -- sh corpora/wide-stream/run.sh build
# Stage the modules, input.bin, runner-amd64, and run.sh at the same relative paths
# on the AMD64 Wago host. Run these commands from that staged working directory.
atock -t test -- sh corpora/wide-stream/run.sh check
atock -t bench -d "as-simd: guarded Wide maps" -e 3m -- \
  sh corpora/wide-stream/run.sh measure
node corpora/wide-stream/report.mjs build/wide-stream/results
```

The script pins Wide and Wago revisions, compiles the AMD64 runner for Linux,
and verifies generated SIMD fallbacks and import call shapes. The Wago runner
checks exact memory contents and trap prefixes against stock SIMD before
measuring both execution orders and buffer phases at 64 KiB and 1 MiB.
The experimental 32-byte and 64-byte schedules require `WAGO_PLUGINS=wide`,
`AS_SIMD_WIDE_STREAM=32` or `64`, and the AMD64 Wago target profile.
