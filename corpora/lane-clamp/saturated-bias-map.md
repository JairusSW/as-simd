# SIMD-free render passes

The transform recognizes consecutive render loops that write the same
destination, with each later loop using the preceding destination as its
only input. It combines their saturating offsets, holds each vector in two
integer words, and writes the final pixels or samples directly. The two
programs with separate passes are exposure bias and PCM DC recovery.

The fast path checks both full spans before running. It accepts disjoint
buffers, exact in-place updates, and backward overlap. The guard dispatches
forward overlap and potentially trapping spans to the original loops
because their intermediate writes can be observable. The tests exhaust every byte
and halfword input, compare overlapping buffers, and check the completed
prefix after a trap.

## ARM64 throughput

Rates are input MiB/s at 1 MiB on an Apple M4 Max. The SWAR control uses the
previous SIMD-free transform and materializes temporary vectors in the
separate passes. The stock columns are from a direct comparison with the
four-vector SWAR schedule. The two JavaScript comparisons use separate
pairs and can report slightly different rates for that schedule.

| Runtime | Program | Previous SWAR → packed SWAR | Stock SIMD → packed SWAR |
| --- | --- | ---: | ---: |
| V8 | Exposure bias | 63 → 19,418 | 17,291 → 19,107 (1.11×) |
| V8 | PCM DC recovery | 47 → 8,790 | 11,770 → 8,831 (0.75×) |
| JavaScriptCore | Exposure bias | 75 → 19,821 | 17,700 → 19,796 (1.12×) |
| JavaScriptCore | PCM DC recovery | 56 → 9,146 | 13,438 → 9,089 (0.68×) |
| Wago | Exposure bias | 52 → 11,745 | 12,430 → 11,745 (0.94×) |
| Wago | PCM DC recovery | 39 → 6,136 | 9,697 → 6,136 (0.63×) |

Four-vector grouping gained 8–17% on V8 and 3–10% on JavaScriptCore
against one vector per iteration. On Wago the exposure result was
within 1% and PCM gained 3%. The four-vector schedule is the ARM64
default. All three default builds matched the measured four-vector
modules byte for byte.

The machine used AC power with background VM and desktop activity.
Each pair processes 8 MiB per round and runs in both module orders.
Wago rotates all variants in each run. The
[raw samples and build hashes](saturated-bias-map-arm64.tar.gz) include
both 64 KiB and 1 MiB.

## Reproduce

Use AssemblyScript 0.28.20 and the Wago checkout pinned by the build script.

```sh
npm run build:transform
sh corpora/lane-clamp/saturated-threshold.sh build saturated-bias-map
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed bias maps' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure saturated-bias-map
node corpora/lane-clamp/report-saturated-threshold.mjs --maps
```

Set `AS_SIMD_WORD_BIAS_MAP=0` to turn off just this pass fusion, or
set it to `1` to use the one-vector schedule. The build checks that the
fast loops perform exactly two 64-bit loads and two 64-bit stores per vector.
To replay the archive, extract it into `build/saturated-bias-map` after
building and run the reporter.
