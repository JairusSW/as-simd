# Q15 PCM windows

The [native SIMD corpus](index.ts) compares a widening multiply,
round, shift, and narrow with the fused SIMD Q15 instruction.
The [SIMD-free corpus](word.ts) uses ordinary Q15 intrinsics with
constant gains.

In the ARM64 packed-arithmetic profile, the transform uses two
32-bit slots per GP word for the rounded products. It handles
positive and negative gains by shifting the recentered samples
as unsigned values and subtracting the gain magnitude. A gain of
−32,768 becomes saturating negation. The minimum signed sample
maps to 32,767.

At 1 MiB on M4 Max, the positive window measured:

| Runtime | Plain SIMD | Previous SWAR | Handwritten SWAR | Optimized SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8 | 55,187 | 3,538 | 8,522 | 9,067 |
| JavaScriptCore | 55,245 | 3,826 | 8,910 | 9,351 |
| Wago | 24,428 | 2,149 | 6,031 | 6,626 |

Rates are MiB/s of input. The optimized saturating mix reached
4,623, 5,067, and 4,229 MiB/s in the same runtime order, gains
of 47%, 41%, and 86% over the previous SWAR lowering. The handwritten
loop uses the same packed arithmetic with explicit GP loads and
stores. The automatic windows and mixer matched an independent
oracle over the full signed 16-bit sample range. The build also
checks overlaps, traps, and live scratch words.
[Raw samples](word-results/arm64).

```sh
npm run build:transform
export AS_SIMD_HALFWORD_SUITE=q15
arch=arm64
out=build/q15-words/results
sh corpora/dot/build-halfword.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: constant Q15 windows' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Build the [stream runner](../stream-order#reproduce) at Wago
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. With SIMD
disabled, set `AS_SIMD_WORD_ARITHMETIC=1` at `-O3` and target
ARM64 to select the measured profile. Set
`AS_SIMD_WORD_Q15_CONSTANT=0` to isolate the previous lowering
or `1` to test the rewrite on another target.
