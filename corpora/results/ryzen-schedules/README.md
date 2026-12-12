# Ryzen scheduling experiments

All captures used the Ryzen 7 7800X3D on Hub, the shared benchmark
lock, and the persistent SSH socket. Each kernel processed a 1 MiB
input span. Node 26.10.0 ran V8, Bun 1.3.14 ran JavaScriptCore, and
Wago used revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.
Each capture includes both execution orders. The JavaScript snapshots
record background desktop activity.

| Candidate | V8 vs control | JavaScriptCore vs control | Wago vs control |
| --- | ---: | ---: | ---: |
| [Native RGBA extraction](native-quad-channels) | 1.13–1.51× | 0.80–1.13× | 1.14–1.39× |
| [Native stereo extraction](native-stereo-shuffles) | 1.04–1.21× | 0.76–0.82× | 1.09–1.15× |
| [Native channel interleave](native-channel-interleave) | 0.76–0.97× | 0.73–1.03× | 0.91–1.11× |
| [Native magnitude fusion](native-magnitude) | 1.13–1.27× | 1.07–1.69× | 1.14–1.67× |
| [Shared packed byte stereo](stereo-byte-stores) | 1.03–1.08× | 1.09× | 0.86–0.95× |
| [Shared packed halfword stereo](stereo-halfword-stores) | 1.51–1.54× | 1.49–1.54× | 1.30–1.38× |
| [Packed RGBA multiply](word-stride4-gather) | 0.97× | 0.84–0.89× | 1.06–1.12× |

V8 reached **67,586 MiB/s** on red-channel extraction, up from
44,654 MiB/s in the matched control. Wago reached **54,783 MiB/s**
on alpha, up from 39,292 MiB/s. For native stereo extraction, V8
reached **23,540 MiB/s** on the right-first byte variant. Wago
reached **17,761 MiB/s** on that variant.

The new 5×5 stencil schedules stayed within 2% of the previous
automatic schedule on Wago. Even the variant whose Wasm loop
matches the handwritten body after normalizing local indices and
alignment hints reached only 44–45% of handwritten throughput.
[Stencil samples](rectangular-loop).

The batch also includes [packed byte routing](channel-shuffle)
and [wide SWAR population counts](word-wide-popcount). Those controls
use the prior SIMD-free optimizer, which still takes the expensive
compatibility paths for these cases. Compare the handwritten and
plain SIMD columns when judging the resulting throughput.

The aligned 24-program native cohort is documented separately.
[Current cohort and Wago results](../../cohort/README.md#ryzen-7-7800x3d-results).

## Replay the samples

Build the selected x64 modules using the matching instructions in
[channel shuffles](../../channel-shuffle/README.md#reproduce),
[packed population counts](../../word-popcount/README.md),
[native magnitude](../../word-lane-algebra/README.md#native-magnitude-fusion),
or [rectangular windows](../../byte-windows/README.md#wide-rectangular-windows).
Use the pinned Twitter payload at `build/twitter.min.json`.
For channel shuffles, select the archive directory name as
`AS_SIMD_CHANNEL_SUITE` during the build. The verifier checks the payload,
module digests, and medians against each pair of raw sample files.

```sh
suite=native-quad-channels
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "corpora/results/ryzen-schedules/$suite"
node corpora/byte-windows/report-native.mjs build/rectangular-loop build/twitter.min.json corpora/results/ryzen-schedules/rectangular-loop rows-wide-loop
```
