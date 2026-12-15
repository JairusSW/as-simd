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

Set `AS_SIMD_EXTREMA_THRESHOLD=0` and `AS_SIMD_SATURATED_THRESHOLD=0`
to isolate the two rules. The runner uses
both profile orders and measures plain SIMD, the transform with the
rule off and on, and the direct comparison written by hand. It also
compares SIMD-free output with the rule off and on. Rates are MiB/s
per source buffer.
