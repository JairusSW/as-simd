# Independent SIMD outputs

These fixtures perform two operations over the same input in separate loops.
They generate an exposure adjustment and highlight mask, a PCM mix and
residual, or complex gain and conjugation. Each input program uses only
AssemblyScript SIMD intrinsics.

The experimental transform recognizes adjacent counted loops with a shared
input and distinct outputs. It checks all memory spans at entry and keeps
the original loop order if a write could overlap any other span or if an
access could trap. The check script compares entire memory regions after
both successful and trapping calls.

| Build | Schedule |
| --- | --- |
| Plain | Original independent SIMD loops |
| Hand, hand4 | Handwritten shared loads with one or four vectors per iteration |
| Hand-mixed | Four vectors per iteration with GP conjugation |
| Interleaved | Automatic shared SIMD loads with one vector per iteration |
| Grouped | Automatic shared SIMD loads with four vectors per iteration |
| Mixed | Grouped with word loads, Boolean operations and stores for the conjugate |
| Extract | Mixed with the words extracted from the shared SIMD loads |

The transform is opt-in through `AS_SIMD_MAP_OUTPUTS`. Values `1`, `4`,
`mixed`, and `extract` select the four automatic schedules.

Use the [pinned input and compiler](../README.md#build-the-24-standalone-programs).
Build the [Wago stream runner](../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set `WAGO_STREAM_RUNNER`
for Wago measurements.

```sh
npm run build:transform
arch=x64
sh corpora/map-fanout/build.sh "$arch-v8" "$arch-jsc" "$arch-wago"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: independent outputs' -- \
  sh corpora/map-fanout/measure.sh "$arch" v8 build/twitter.min.json build/map-fanout/results
```

Use `jsc` for Bun and `wago` for the Wago runner. Use `arm64` on Apple
Silicon. The harness checks both outputs and captures nine timed rounds
in each module order at 1 KiB, 64 KiB, and 1 MiB. Throughput uses the
byte length of one input span.
