# Comparing clipped image and audio samples

An equality test at a clipping limit can use an ordered comparison of
the original value. A test for an interior value can use equality on
the original value. Both rewrites skip the clamp for that test.
The SIMD and packed-word passes use the same signedness and lane-width
rules. Only constant broadcasts are removed. Input evaluation and
memory access order are preserved.

The AssemblyScript maps test a highlight limit, an inverse shadow limit,
a PCM floor, an interior marker in signed 32-bit samples, and the output
limits of saturating exposure and PCM offsets. Comparing a saturated
offset against an output limit becomes a comparison against an adjusted
threshold on the original values.
The independent oracle checks every byte and halfword encoding, 32-bit
boundary values, unaligned addresses, overlaps in both directions,
and exact stores before an out-of-bounds trap. The Wago runner compares
the complete output buffer against the plain SIMD build.
For each engine profile, the build checks that the automatic SIMD and
SWAR modules match their corresponding handwritten modules byte for byte.

## M4 Max results

Each row uses the geometric mean across the six maps. Rates count
input MiB/s. The rule-off columns compare paired builds with the
same transform settings and the clipping rules disabled in the control.

| Runtime | Size | Plain SIMD | Automatic SIMD | vs plain SIMD | vs rule off | Optimized SWAR | SWAR vs rule off |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 37,542 | 72,907 | 1.94× | 1.06× | 13,412 | 2.13× |
| JavaScriptCore | 64 KiB | 53,345 | 103,052 | 1.93× | 1.35× | 11,015 | 1.56× |
| Wago | 64 KiB | 23,571 | 47,307 | 2.01× | 1.47× | 9,912 | 2.37× |
| V8 | 1 MiB | 37,516 | 55,861 | 1.49× | 1.13× | 13,172 | 2.08× |
| JavaScriptCore | 1 MiB | 53,224 | 67,038 | 1.26× | 1.03× | 10,726 | 1.47× |
| Wago | 1 MiB | 26,620 | 57,103 | 2.15× | 1.47× | 10,425 | 2.47× |

Wago's 1 MiB shadow mask reached 56,139 MiB/s, **1.58×** the rule-off
SIMD build. The same Wago mask reached 11,424 MiB/s without SIMD,
**3.20×** the rule-off SWAR build. JavaScriptCore's shadow mask reached
**1.77×** its SIMD control at 64 KiB. The optimized SWAR geometric means
at 1 MiB were 0.35×, 0.20×, and 0.39× plain SIMD for V8, JavaScriptCore,
and Wago.

The JavaScript and Wago runs used separate exclusive batches on the
same M4 Max. The JavaScript receipts recorded background desktop and
VM activity. All nine profiles of the original 24-program corpus
rebuilt byte for byte on each architecture and passed the output oracle.
The six default ARM64 SIMD and SWAR builds also matched the exact
candidate modules used for timing.
[Timing receipts, Wasm, runtime revisions, and cohort hashes](results/arm64-clip-gates.tar.gz).

## Reproduce

Build and measure on ARM64 with the same source and optimization level:

```sh
atock -t build -d 'as-simd: clip gates' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  sh corpora/lane-clamp/saturated-threshold.sh build clip-gates
'
atock -t bench -d 'as-simd: clip gates on V8, JavaScriptCore and Wago' -e 5m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/lane-clamp/saturated-threshold.sh measure clip-gates
node corpora/lane-clamp/report-saturated-threshold.mjs --clips
```

Replay the archived measurements without retiming:

```sh
mkdir -p build/clip-replay
tar -xzf corpora/lane-clamp/results/arm64-clip-gates.tar.gz -C build/clip-replay
node corpora/lane-clamp/report-saturated-threshold.mjs --clips build/clip-replay > build/clip-replay/rebuilt.jsonl
cmp build/clip-replay/summary.jsonl build/clip-replay/rebuilt.jsonl
```

Set `AS_SIMD_EXTREMA_THRESHOLD=0` and `AS_SIMD_SATURATED_THRESHOLD=0`
to isolate the two rules. The runner uses
both profile orders and measures plain SIMD, the transform with the
rule off and on, and the direct comparison written by hand. It also
compares SIMD-free output with the rule off and on. Rates are MiB/s
per source buffer.
