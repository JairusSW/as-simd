# Keeping horizontal extrema in SIMD registers

The AssemblyScript kernels scan unsigned 32-bit depth values, signed
16-bit PCM samples, and unsigned 8-bit luminance values. They reduce all
the lanes into a scalar minimum or maximum for each input vector. The
transform keeps the extrema in SIMD lanes across iterations, then reduces
them and combines the result with the original scalar seed at loop exit.

The recognizer checks the exact integer comparison, lane width and
signedness, and that each lane contributes once. The scalar accumulator
and temporary values must be private to the update. The transform keeps
the original loads, loop tail and stores in order. A zero-count call
preserves the scalar seed, even if the seed lies outside the SIMD lane
range. The tests compare values with an independent integer oracle and
exercise unaligned pointers, overlap, and memory traps. A separate test
checks that a loop publishing each intermediate extremum keeps its
original lowering.

On ARM64, the V8 and JavaScriptCore speed profiles use four independent
SIMD accumulators. Wago uses two. Set `AS_SIMD_HORIZONTAL_EXTREMA=0`
to disable the pass or set it to `1`, `2`, or `4` to select an
accumulator count.

## M4 Max results

Rates are MiB/s of input at 1 MiB. Parentheses give speedup over plain
SIMD. The JavaScript rates come from direct pairs against plain SIMD.
Wago rotates all six profiles in the same rounds.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Unsigned 32-bit depth minimum | 103,617 (5.60×) | 103,006 (5.19×) | 42,397 (2.81×) |
| Signed 16-bit PCM peak | 105,095 (10.89×) | 104,862 (9.92×) | 41,451 (5.79×) |
| Unsigned byte luminance maximum | 103,340 (26.37×) | 103,845 (19.27×) | 42,323 (11.09×) |

At 1 MiB, the selected schedules reached 0.998–1.003× handwritten SIMD
on V8, 0.997–1.021× on JavaScriptCore, and 1.003–1.027× on Wago.
One JavaScriptCore depth comparison at 64 KiB varied sharply with its
paired control. The direct comparisons with plain and handwritten SIMD
at that size reached 117,844 and 115,524 MiB/s respectively. The same
four-accumulator build reached 36,442 MiB/s when paired with the previous
optimizer. The capture repeatedly scans the same input buffers and ran
on AC power with background virtualization and indexing activity.
[Raw samples, module hashes, and paired rates](results/arm64).

## Reproduce

Use AssemblyScript 0.28.20, the [pinned Twitter fixture](../README.md#build-the-24-standalone-programs),
and the pinned Wago source revision in the runner script. The build
validates the generated and handwritten variants against the same
independent oracle. The default check compares the selected profiles
with the measured modules byte for byte.

```sh
npm run build:transform
root=build/horizontal-extrema
input=build/twitter.min.json
sh corpora/horizontal-extrema/build.sh arm64
sh corpora/horizontal-extrema/build.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/horizontal-extrema/measure.sh arm64 "$input" "$root/wago-build/wago" check
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: horizontal SIMD extrema' -- \
  sh corpora/horizontal-extrema/measure.sh arm64 "$input" "$root/wago-build/wago"
node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results"
```

Extract the raw archive and pass its `results` directory to the reporter
to replay the capture against rebuilt modules.
