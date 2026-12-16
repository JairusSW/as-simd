# Guarded wide streaming maps for Wago

This experiment uses the ordinary AssemblyScript SIMD code in
[`applications/buffers.ts`](../applications/buffers.ts). It compares stock
SIMD, handwritten unrolled SIMD, the standard as-simd transform, and the
32-byte and 64-byte Wide schedules, plus whole-span AVX2 and NEON schedules. The corpus covers PCM mix, residual and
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
prefix. ARM64 advances the base pointers once per group and uses paired
NEON loads and stores. The original AssemblyScript loop handles the remainder and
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
The separate `span` profile uses `WAGO_PLUGINS=span-stream` with either
the AMD64 or ARM64 Wago target. The local provider in [`span.go`](span.go) registers this
experimental ABI. Plain AssemblyScript source and plugin-free builds need
no provider. The runner checks direct span calls under both Wago bounds
strategies before sampling.

## Reproduce ARM64

```sh
export AS_SIMD_WIDE_STREAM_TARGET=arm64
export AS_SIMD_WIDE_STREAM_DIR=build/wide-stream-arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/wide-stream/run.sh build
atock -t test -- sh corpora/wide-stream/run.sh check
atock -t bench -d 'as-simd: paired NEON spans' -e 3m -- sh corpora/wide-stream/run.sh measure
node corpora/wide-stream/report.mjs "$AS_SIMD_WIDE_STREAM_DIR/results"
```

The `span` profile issues 128-byte groups. On ARM64, `span-memory256`
uses 256-byte NEON groups with a 128-byte remainder. `span-memory` uses
GP registers for selected bitmap and parity blocks alongside NEON and
loads the horizontal-maximum window's two lookahead bytes into a GP
register. The ARM64 checks require native lowering in Wago and compare
all output bytes and the prefix written before a trap.

### M4 Max measurements

With `WAGO_PLUGINS=span-stream` on ARM64, as-simd selects the 128-byte
NEON schedule for the PCM, blend, and bitmap loops. It selects the
mixed GP/NEON schedule for horizontal morphology and keeps the
existing Wago schedule for RAID parity. Explicit schedule overrides
build each experimental variant.

At 1 MiB, the paired comparisons measured the following:

| Kernel | Aligned MiB/s | vs. stock SIMD | Offset by one byte MiB/s | vs. stock SIMD |
|---|---:|---:|---:|---:|
| PCM mix | 37,246 | 1.57× | 34,941 | 1.49× |
| PCM residual | 40,763 | 1.70× | 34,928 | 1.47× |
| PCM magnitude | 61,568 | 2.24× | 52,791 | 1.93× |
| Luma blend | 38,799 | 1.62× | 35,107 | 1.48× |
| Horizontal morphology | 55,798 | 4.16× | 50,820 | 3.79× |
| Bitmap difference | 37,788 | 1.56× | 34,998 | 1.50× |
| RAID parity | 28,239 | 1.41× | 29,060 | 1.53× |

The GP lookahead improved horizontal morphology by 3–8% over paired
NEON and 34–45% over the previous transform across both sizes and
alignments. The mixed bitmap schedule reached 61–95% of paired NEON.
The existing Wago parity schedule remained ahead when the buffers
were offset by one byte.
[Per-map results](results/m4-max-neon-span.md) ·
[Raw samples](results/m4-max-neon-span-samples.tar.gz) ·
[Build and runner hashes](results/m4-max-neon-span.json).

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

## Whole-span results on Ryzen 9 5950X

The AVX2 span schedule beat the existing transform and the handwritten SIMD
control in all 28 cases. It reached 1.50× stock SIMD in 27 cases. The exception
was aligned 1 MiB PCM mix at 1.40×. All five baseline modules were byte-identical
to the earlier per-tile experiment.

At 1 MiB, each cell gives the span throughput and its speedup over stock SIMD.

| Kernel | Aligned | Offset by one byte |
|---|---:|---:|
| PCM mix | 24,096 MiB/s · 1.40× | 18,764 MiB/s · 2.05× |
| PCM residual | 24,830 MiB/s · 1.64× | 19,220 MiB/s · 2.13× |
| PCM magnitude | 40,430 MiB/s · 1.89× | 30,336 MiB/s · 2.96× |
| Luma blend | 29,061 MiB/s · 1.77× | 19,919 MiB/s · 2.30× |
| Horizontal morphology | 36,802 MiB/s · 2.49× | 29,603 MiB/s · 3.41× |
| Bitmap difference | 28,664 MiB/s · 1.63× | 20,957 MiB/s · 2.24× |
| RAID parity | 22,303 MiB/s · 1.63× | 19,195 MiB/s · 2.38× |

RAID parity at a one-byte offset improved 1.62× over the existing transform.
Horizontal morphology at the same offset improved 1.72× over the handwritten
control.

[All span comparisons](results/ryzen-5950x-span.md) ·
[Raw span samples](results/ryzen-5950x-span-samples.tar.gz) ·
[Span build and verification record](results/ryzen-5950x-span.json)

## AVX2 memory operands and group width

The span experiment also builds two memory-operand profiles. Set
`AS_SIMD_WAGO_SPAN_SCHEDULE=memory` to fold the second load into the
arithmetic instruction, or `memory256` to do that in 256-byte groups.
The 256-byte schedule can finish with a 128-byte group. Both profiles
use the existing `WAGO_PLUGINS=span-stream` loop recognition and bounds
guards. The default `span` profile uses the original 128-byte groups.

The sweep runs both sizes (64 KiB and 1 MiB), aligned and one-byte-offset
buffers, and both measurement orders. It includes the stock AssemblyScript
loops, the handwritten loops, and the previous as-simd schedules.

On the Ryzen 9 5950X, the 128-byte memory-operand profile gained 5–8% over
the existing span loop on five of the seven maps at 64 KiB with one-byte
offsets. PCM mix reached 34,192 MiB/s in that case. At aligned 1 MiB,
PCM mix reached 1.34× stock SIMD with the 128-byte memory profile and
1.42× with the 256-byte profile. The original span loop reached 1.44×
at 21,039 MiB/s. The 256-byte profile's strongest gain over the original
at aligned 1 MiB was RAID parity at 1.03×. Both memory schedules remain
experimental selections.

All eight profiles matched the Wago reference on output, overlaps, and
trap prefixes. All three span profiles also passed malformed-call checks
under explicit bounds checks and signal-based checks.
[Per-map results](results/ryzen-5950x-memory.md) ·
[Raw samples](results/ryzen-5950x-memory-samples.tar.gz) ·
[Build hashes and verification record](results/ryzen-5950x-memory.json).
