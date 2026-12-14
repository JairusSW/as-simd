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

Both passes also recognize indexed `for` loops. The native pass accepts
an entry comparison between integer locals or constants and preserves the
original scalar seed when that comparison is false. The SIMD-free pass
recognizes a local `u32` counter starting at zero, increasing to a
`u32` bound, and loading from `src + (usize(i) << 4)` with an optional
constant offset binding. It preserves the caller's source pointer and
bound. The tests exercise both address forms, reject truncated offset
bindings, and verify the SIMD-free shared-memory fallback.

On ARM64, the V8 and JavaScriptCore speed profiles use four independent
SIMD accumulators. Wago uses four for indexed loops and two for
decrementing loops. Set `AS_SIMD_HORIZONTAL_EXTREMA=0`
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

### Indexed loops at 1 MiB

Rates are MiB/s of input, with speedup over the indexed plain SIMD build
in parentheses. The four-accumulator Wago build reproduced the selected
default byte for byte. It was 1.47–1.52× as fast as the handwritten SIMD
reference. V8 and JavaScriptCore reached 0.99–1.00× that reference.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Unsigned 32-bit depth minimum | 98,669 (5.43×) | 98,499 (5.06×) | 60,283 (4.09×) |
| Signed 16-bit PCM peak | 97,950 (10.87×) | 99,951 (9.89×) | 61,304 (8.56×) |
| Unsigned byte luminance maximum | 97,283 (16.17×) | 104,187 (19.35×) | 60,265 (16.16×) |

The SIMD-free indexed path reached 29.72–59.93× the previous
allocation-heavy lowering, 1.75–3.83× handwritten SWAR, and
0.85–3.19× plain SIMD. This capture ran on AC power with background
virtualization and concurrent runtime tests. The rates describe this
paired run. [Raw samples, module hashes, and paired rates](indexed-results/arm64).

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

Set `AS_SIMD_EXTREMA_INDEXED=1` for the build, check, measurement, and
report commands to select the indexed versions of these same kernels.
The native and SIMD-free scripts write to `build/horizontal-extrema-indexed`
and `build/horizontal-extrema-swar-indexed` respectively. Set
`AS_SIMD_EXTREMA_SIZES=1048576` to run the 1 MiB cases only.

## SIMD-free reductions in GP registers

The SIMD-free optimizer recognizes the same counted AssemblyScript
reductions in a local helper or directly in the loop body. On the ARM64
speed profiles, it uses two independent sets of packed 8- or 16-bit
extrema and scalar 32-bit extrema for depth values. The loop reads each
vector in source order and combines the original scalar seed only after
reading the input. The source cursor and the postdecrement counter retain
their values on exit. The pass skips shared memory and loops that publish
intermediate results.

The previous SIMD-free lowering allocated a temporary vector object
and extracted each lane on every iteration. The new path is
allocation-free. It preserves the original memory trap behavior by
forming each vector's wrapping base before loading its words.

At 1 MiB on M4 Max, rates in MiB/s and ratios to the previous SIMD-free
optimizer were as follows. JavaScript used independent two-order pairs
and Wago rotated the builds. The capture ran on AC with background VM
and indexing activity.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Unsigned 32-bit depth minimum | 15,515 (32.86×) | 26,648 (45.06×) | 13,667 (36.22×) |
| Signed 16-bit PCM peak | 12,316 (34.40×) | 12,420 (29.88×) | 11,577 (38.70×) |
| Unsigned byte luminance maximum | 12,249 (46.62×) | 12,192 (48.28×) | 11,664 (57.16×) |

The selected path reached 1.74–3.75× handwritten GP throughput across
the nine 1 MiB comparisons. Compared with the plain SIMD loop that
extracts each lane, byte luminance reached 3.27× on V8, 2.31× on
JavaScriptCore, and 3.15× on Wago. The optimized native SIMD schedules
above still lead at 1 MiB.
[Module hashes, raw samples, and per-kernel comparisons](swar-results/arm64).

Set `AS_SIMD_WORD_HORIZONTAL_EXTREMA=0` to restore the previous fallback.
The corpus also compares a guarded one-bank schedule (`packed`), a
guarded two-bank schedule (`banks`), a guarded hybrid (`scalar32`),
and two allocation-free forms (`direct` and `direct32`). The default
reproduces the measured `direct32` Wasm byte for byte on V8,
JavaScriptCore, and Wago. The build validates the SIMD-free Wasm with
SIMD features disabled and checks the direct variants against native
SIMD on overlap and trap cases. The CI suite also checks the live cursor
case and compares shared-memory code with the optimization disabled.

```sh
npm run build:transform
root=build/horizontal-extrema-swar
input=build/twitter.min.json
sh corpora/horizontal-extrema/swar.sh arm64 build
sh corpora/horizontal-extrema/swar.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/horizontal-extrema/swar.sh arm64 check "$input" "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: packed GP horizontal extrema' -- \
  sh corpora/horizontal-extrema/swar.sh arm64 measure "$input" "$root/wago-build/wago"
node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results"
```

For archive replay, extract `samples.tar.gz` and pass the extracted
`results` directory to the same reporter.
