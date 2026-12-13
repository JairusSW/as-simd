# Saturating SIMD gain

Widened PCM and luma gain stages often finish with a saturating
narrow. For gains of 2, 3, and 4, the transform can accumulate
the input at the original lane width with saturating addition.
Each partial sum moves in the same direction, so reaching a
limit early gives the same result. Signed gains of −1 and −2
use saturating negation first, including at the signed minimum.

The rule recognizes literal shifts, wide multiplies, and
widening multiplies. The two halves must use the same captured
input and agree on the coefficient and lane signedness. A saved
coefficient is reused only at the same lane width. The rewrite
keeps that local assignment and its order relative to a trapping
input load. A build with `AS_SIMD_SATURATING_GAIN=0` isolates the
pass.

The corpus covers all 65,536 signed halfword values for each
PCM operation and all 256 luma values. The build checks the
emitted narrow instructions, unsafe coefficient reuse, overlap,
traps, and preceding writes.

```sh
npm run build:transform
arch=arm64
root=build/saturating-gain
sh corpora/saturating-mix/gain-build.sh "$arch"
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: saturating SIMD gain' -- \
  sh corpora/stream-cursors/measure-tiles.sh "$arch" build/twitter.min.json \
    "$root/results-$arch" "$root/wago-build/wago" --saturating-gain
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/results-$arch"
```

## M4 Max throughput

At 1 MiB, the automatic rates below are MiB/s of input.
Multipliers compare with plain SIMD. The JavaScript comparisons
use separate matched pairs with the previous as-simd control.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM ×2 | 55,934 (1.49×) | 67,477 (1.82×) | 39,414 (1.63×) |
| PCM ×4 | 48,959 (1.27×) | 72,714 (1.70×) | 38,026 (1.53×) |
| Luma ×3 | 48,474 (1.72×) | 66,399 (1.89×) | 38,318 (1.66×) |
| PCM ×−2 | 49,425 (1.72×) | 70,810 (1.82×) | 41,018 (1.77×) |

At 64 KiB, speedups over plain SIMD ranged from 1.40× to 2.68×.
The automatic and handwritten modules compiled with the transform
are byte-identical on all three runtime profiles. Their observed
timing ratios ranged from 0.88× to 1.05×. The M4 ran on AC power
with background virtualization and indexing.

Extract the archive and point the report command at the extracted
`results-arm64` directory to replay the summaries.
[Both sizes and all comparisons](gain-results/arm64.jsonl),
[raw samples and module hashes](gain-results/arm64.tar.gz).
