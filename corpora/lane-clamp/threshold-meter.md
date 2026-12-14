# Rendering with threshold and clipping meters

Four AssemblyScript programs render biased pixels or PCM samples into one
buffer, then scan that buffer for highlights, shadows, or clipping at either
PCM rail. The native transform can combine the two passes into one guarded
loop. This experiment compares two ways to evaluate the count directly on
the original, already loaded samples.

- The SIMD schedule renders and counts in vector lanes. The shifted
  cutoff lets the count proceed independently of the saturating render.
- The mixed schedule renders in SIMD and counts in two packed halves in
  integer registers. It widens the byte bins before horizontally summing
  each batch. A batch uses at most 124 vectors so a byte bin cannot overflow.

For an upper clipping count, equality to the positive rail after saturation
becomes an inclusive lower bound on the input. For the lower rail it becomes
an inclusive upper bound. The whole-span and overlap checks stay in place.
The correctness fixture checks all byte and halfword inputs, dense batches
around the flush boundary, shifted overlap in both directions, and the
partially completed output on a trap.

The [SIMD-free comparison](threshold-meter-words.md) measures both packed
integer count schedules against handwritten SWAR and stock SIMD.

## ARM64 results

At 1 MiB on M4 Max, the halfword clipping schedule improved on the previous
fused transform in each runtime. Rates are input MiB/s from matched runs.

| Runtime | Upper PCM rail | Lower PCM rail |
| --- | ---: | ---: |
| V8 | 35,764 → 46,774 (1.31×) | 35,153 → 45,335 (1.29×) |
| JavaScriptCore | 30,057 → 47,662 (1.59×) | 30,803 → 47,452 (1.54×) |
| Wago | 22,706 → 28,101 (1.24×) | 22,864 → 26,867 (1.18×) |

All Wago variants ran together in rotating order. Compared with plain
SIMD and handwritten single-pass SIMD, the schedules selected by the
default ARM64 profile reached:

| Kernel | Plain SIMD | Handwritten SIMD | Selected as-simd |
| --- | ---: | ---: | ---: |
| Highlight meter | 16,214 | 18,315 | 27,102 |
| Shadow meter | 16,613 | 21,895 | 27,039 |
| Upper PCM rail | 11,316 | 21,786 | 28,101 |
| Lower PCM rail | 11,292 | 22,211 | 26,867 |

The mixed GP count reached 38–57% of the translated SIMD schedule across
the twelve 1 MiB pairs. It adds lane extractions and packed comparison
arithmetic to the hot loop. The default uses the translated, batched SIMD
count for signed and unsigned halfword clipping rails on ARM64 V8,
JavaScriptCore, and Wago. It keeps the existing forwarding schedule for
the byte meters. The default-profile build checks each function against the
measured version of that function.

The machine was on AC power with background VM and desktop activity.
Measurements used 8 MiB per round in both module orders. The
[raw samples and hashes](threshold-meter-arm64.tar.gz) include both
64 KiB and 1 MiB runs.

## Reproduce

Use AssemblyScript 0.28.20 and the pinned Wago checkout available to the build
script.

```sh
npm run build:transform
sh corpora/lane-clamp/threshold-meter.sh build
sh corpora/lane-clamp/threshold-meter.sh verify-default
python3 ~/benchmark-lock.py --wait --owner 'as-simd: render and meter timing' -- \
  sh corpora/lane-clamp/threshold-meter.sh measure
node corpora/lane-clamp/report-threshold-meter.mjs
```

`AS_SIMD_MAP_SATURATED_THRESHOLD=simd` selects the translated SIMD count
and `swar` selects the mixed schedule. Set it to `0` to keep counting the
forwarded rendered value. The benchmark also includes plain SIMD and a
handwritten, single-pass SIMD loop.

To replay the archived timings, extract the archive into
`build/threshold-meter` after building and run the reporter. The reporter
checks input and module hashes, buffer phase, sample counts, and medians.
