# Guarded wide streaming maps for Wago

This experiment uses the ordinary AssemblyScript SIMD code in
[`applications/buffers.ts`](../applications/buffers.ts). It compares stock
SIMD, handwritten unrolled SIMD, the standard as-simd transform, and the
32-byte and 64-byte Wide schedules, plus a whole-span AVX2 schedule. The corpus covers PCM mix, residual and
magnitude, luma blend, horizontal morphology, bitmap difference and RAID parity.

The optimizer widens adjacent iterations of a single-store loop after proving
the complete read and write spans are in bounds and that an early load cannot
miss a preceding write. The original loop handles short buffers, unsafe
overlaps, trapping spans and the tail. Each eligible loop can include a tree of
lane-local SIMD operations and loads from multiple streams. Single-operation
loops use Wide's checked memory operations directly. Larger expressions keep
intermediate results in Wide's register carriers. A normal SIMD build has no
Wide imports.

The whole-span schedule calls one optional Wago instruction for the largest
128-byte-aligned prefix of an eligible loop. The plugin checks the length and
endpoints itself before writing any memory, including when the guest calls the
import directly. Its AMD64 lowering carries one byte index across the complete
prefix. The original AssemblyScript loop still handles the remainder and
preserves ordered writes before a trap.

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
The separate `span` profile uses `WAGO_PLUGINS=span-stream` with the same
AMD64 Wago target. The local provider in [`span.go`](span.go) registers this
experimental ABI. Plain AssemblyScript source and plugin-free builds need
no provider. The runner checks direct span calls under both Wago bounds
strategies before sampling.

## Ryzen 9 5950X results

The 64-byte schedule reached 1.50× stock SIMD in 10 of 28
workload, size, and alignment combinations. It exceeded the existing transform
in two combinations and fell short of the handwritten SIMD control in all 28.
The experiment stays opt-in.

At 1 MiB and a one-byte buffer offset, the 64-byte schedule measured:

| Kernel | MiB/s | vs stock SIMD | vs existing as-simd |
|---|---:|---:|---:|
| PCM mix | 14,337 | 1.56× | 0.79× |
| PCM residual | 14,987 | 1.60× | 0.78× |
| PCM magnitude | 19,511 | 1.82× | 0.68× |
| Luma blend | 15,047 | 1.58× | 0.77× |
| Horizontal morphology | 10,904 | 1.26× | 0.43× |
| Bitmap difference | 14,710 | 1.57× | 1.03× |
| RAID parity | 11,458 | 1.30× | 0.84× |

Wago's AMD64 memory-call lowering materializes scalar arguments into stack
slots, and Wide's checked operations take the input and output addresses again
on every tile. Widening reduced the arithmetic instruction count but still
paid those costs inside the loop.

[All comparisons](results/ryzen-5950x.md) ·
[Raw samples](results/ryzen-5950x-samples.tar.gz) ·
[Toolchain and build hashes](results/ryzen-5950x.json) ·
[Compatibility checks](results/qualification.json)
