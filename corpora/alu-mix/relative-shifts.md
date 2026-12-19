# Mixed 64-bit lanes with relative pointers

The [AssemblyScript kernel](relative-shifts.ts) hashes 64-bit lanes while
addressing its output as `dst + (src - base)`. Its load and store addresses
contain only local reads and nontrapping integer arithmetic. The mixed-lane
pass previously accepted additions alone, leaving this ordinary relative
pointer loop entirely on SIMD. The automatic ARM64 rule now permits one
subtraction per address. The existing loop, bounds, aliasing, and memory
guards still apply. Calls, pointer assignments, divisions, and longer
arithmetic chains are excluded.

On ARM64 V8 and JavaScriptCore, the speed profile selects the broader
match automatically. The AMD64 V8 candidate gains over stock SIMD but loses
to the prior transform, so AMD64 and Wago defaults keep the previous match.
`AS_SIMD_MIXED_ADDRESS_ARITH=1` permits one pure subtraction, multiplication,
shift, or bitwise operation for an experiment;
`0` restores the previous address rule. The matcher uses operation and
address shape, with no source or function-name check.

Paired throughput is MiB/s of input with a runtime shift of 19, across nine
samples in each module order. `control` disables only the new address rule;
its module hash was identical whether that rule or the entire runtime-shift
rewrite was disabled for this kernel. All ARM64 results are from an M4 Max;
AMD64 is a Ryzen 9 5950X.

| Host / runtime | Input | Stock SIMD | Prior transform | Broader match | vs. stock | vs. prior |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ARM64 V8 | 64 KiB | 9,406 | 10,041 | 17,158 | 1.824× | 1.694× |
| ARM64 V8 | 1 MiB | 9,400 | 9,980 | 18,353 | 1.952× | 1.800× |
| ARM64 JavaScriptCore | 64 KiB | 11,050 | 11,407 | 17,744 | 1.606× | 1.586× |
| ARM64 JavaScriptCore | 1 MiB | 11,534 | 11,448 | 19,469 | 1.688× | 1.713× |
| AMD64 V8 | 64 KiB | 5,953 | 7,397 | 6,585 | 1.106× | 0.904× |
| AMD64 V8 | 1 MiB | 5,746 | 7,424 | 6,804 | 1.184× | 0.890× |

The [archived receipts](results/relative-shifts) contain the source and
module hashes, nine timing pairs per order and size, and host snapshots.
The [reporter](report-relative-shifts.mjs) verifies the hashes and computes
the geometric ratios. The [oracle](check-relative-shifts.mjs) checks each
build against scalar 64-bit arithmetic for negative and oversized shift
counts, unaligned spans, exact and shifted overlap, and writes before
memory traps. The build script ran it on stock, control, default, and forced
modules for both architectures and all three engine profiles. The
ARM64 JavaScript profiles emit the forced module by default; the other
profiles emit the control module by default.

```sh
atock -t build -d 'as-simd: build transform' -- npm run build:transform
for engine in v8 jsc wago; do
  atock -t build -d "as-simd: relative pointer $engine" -- \
    sh corpora/alu-mix/build-relative-shifts.sh arm64 "$engine"
done
atock -t bench -d 'as-simd: relative pointer pairs' -e 5m -- \
  sh corpora/alu-mix/measure-relative-shifts.sh arm64
node corpora/alu-mix/report-relative-shifts.mjs
```

On an AMD64 host use `x64` in the build and measurement commands. The
measurement script skips Bun when it is unavailable. The same source and
module hashes identify the archived AMD64 V8 run.
