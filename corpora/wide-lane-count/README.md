# Batched 32- and 64-bit predicate counts

The corpus covers audio clipping, missing and loud floating-point
samples, a double-precision telemetry range, and unsigned integer
watermarks. The AssemblyScript source uses ordinary comparisons,
bitmasks, and population counts.

The transform keeps up to three independent counts in vector
registers. The lane schedule subtracts all-ones comparison masks
from vector accumulators and reduces them on exit. The packed
schedule narrows four 32-bit masks to one byte vector. It widens and
flushes the byte accumulator after at most 128 groups. A signed
narrow preserves the original sign bits. The packed profile uses
the ordinary lane schedule for 64-bit predicates.

Both schedules check every input span before grouping the loads.
The original loop handles the tail and potentially trapping spans.
The checker covers mixed inputs and all-hit batches across the byte
flush boundary, including NaNs, signed zero, infinities, unaligned
addresses, aliasing, and the order of writes at a memory trap.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/wide-lane-count/run.sh build "$arch"
atock -t bench -d 'as-simd: wide per-lane predicate counts' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/wide-lane-count/run.sh measure "$arch"
out="build/wide-lane-count/$arch"
node corpora/wide-lane-count/report.mjs "$out/results" "$out"
```

Use `AS_SIMD_WIDE_LANE_BATCH=lanes`, `packed`, or `0` to select
a schedule explicitly. For AMD64, cross-build the Wago runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and transfer the compiled
modules, fixture, runner, and measurement scripts.

## M4 Max

The ARM64 speed profiles use lane accumulators for floating-point
predicates. V8 and JavaScriptCore use packed byte counts for a single
32-bit integer comparison against a constant threshold. Wago uses
lane accumulators for the integer predicate too.

| Runtime | MiB/s at 1 MiB | vs stock SIMD | vs matched transform | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 39,024–85,877 | 2.49–3.76× | 2.46–3.76× | 1.17–1.53× |
| JavaScriptCore | 39,826–87,393 | 2.23–3.66× | 2.25–3.72× | 1.00–1.44× |
| Wago | 39,975–45,369 | 1.85–3.30× | 1.59–3.31× | 1.00–1.23× |

Speedups cover 64 KiB and 1 MiB. Throughput comes from the direct
stock SIMD pairs. Use `run.sh verify-profile` with the compiled
profiles present to compare the selected Wasm functions with the
measured functions. [Rates](results/arm64.md) · [Raw paired samples](results/arm64-samples.tar.gz).

## Ryzen 9 5950X

The AMD64 V8 and JavaScriptCore profiles use lane accumulators for
the four kernels. Wago selects the new lane schedule for loops with
multiple counts. Its existing single-count path is already close
to the new schedule in these measurements.

| Runtime | MiB/s at 1 MiB | vs stock SIMD | vs matched transform | vs handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 46,540–54,003 | 1.93–2.80× | 1.35–2.19× | 1.70–2.88× |
| JavaScriptCore | 25,362–65,413 | 1.44–2.06× | 1.34–2.08× | 0.65–1.19× |
| Wago, floating-point sample summary | 28,114 | 1.76–1.87× | 1.27–1.31× | 1.04–1.05× |

The 64 KiB JavaScriptCore audio comparison against handwritten SIMD
varied by module order. The paired median was 0.65×, and the 1 MiB
comparison reached parity. [Rates](results/x64.md) · [Raw paired samples](results/x64-samples.tar.gz).
