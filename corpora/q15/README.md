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

## Alternating gains for interleaved stereo

Ordinary `i16x8.q15mulr_sat_s` calls with a repeating pair of
literal coefficients now lower to packed integer arithmetic
in the same profile. One 64-bit multiply handles two left
samples and another handles two right samples. The packed
bias correction prevents borrows between lanes. A minimum
sample at a gain of −32,768 saturates independently in each channel.

The M4 Max run used 1 MiB input buffers. Each cell reports the
automatic SIMD-free rate in MiB/s and its ratio to the previous
SIMD-free lowering in the same comparison.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Stereo gain | 8,410 · 2.78× | 8,994 · 2.82× | 6,600 · 3.60× |
| Pan with one channel muted | 9,167 · 1.24× | 9,302 · 1.06× | 9,057 · 1.78× |
| Stereo phase reversal | 6,839 · 2.25× | 7,606 · 2.39× | 4,789 · 2.62× |
| Saturating stereo mix | 4,738 · 1.53× | 5,170 · 1.46× | 4,134 · 1.83× |

The automatic code was within 1% of or faster than the handwritten
SWAR loops that call the same packed arithmetic directly. Plain
SIMD remained roughly 3–7× faster than optimized SWAR. Capture
snapshots on December 12, 2026 recorded AC power, a background VM,
and Spotlight activity. The build checks every signed halfword
in both channels, overlap, memory boundary traps, and the live
fallback scratch values. [Raw samples](word-results/stereo-arm64)

Use the reproduction commands above with
`AS_SIMD_HALFWORD_SUITE=q15-stereo`, an output directory under
`build/q15-stereo`, and `1048576` after `"$WAGO_STREAM_RUNNER"`
to capture the reported buffer size. Rebuild the stream runner
with the current [runner source](../stream-order/wago.go).
