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
