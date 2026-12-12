# Signed and unsigned rounded midpoints

The signed fixture mixes two PCM channels at equal gain. Its original
SIMD loop widens both operands, adds one before an arithmetic right shift,
and narrows the result. The ARM64 V8, JavaScriptCore and Wago profiles
and the x64 V8 and JavaScriptCore profiles recognize this pattern.
Set `AS_SIMD_SIGNED_AVERAGE=1` to force it or
`AS_SIMD_SIGNED_AVERAGE=0` to disable it. The lowering flips the sign bit of each input lane,
uses one unsigned rounded average, and flips the output sign bit. The
same integral offset applied to both operands preserves the round toward
positive infinity.

The handwritten `hand` profile uses the same biased average. The
`shift` profile computes the midpoint as
`(a | b) - ((a ^ b) >> 1)` with an arithmetic shift at the original lane
width. The `floor` check removes the rounding bias and verifies that the
compiler retains its original result. Checks cover every byte pair
and every halfword against boundary values and its complement.

At 64 KiB on M4 Max, the automatic loop reached **37,453–38,203 MiB/s**
on V8, **40,376–40,567 MiB/s** on JavaScriptCore, and
**20,736–21,014 MiB/s** on Wago in the plain SIMD comparisons. These
rates were **1.66–1.69×**, **2.05–2.06×**, and **1.42–1.44×** the
widened loops. The handwritten signed-shift loop stayed within 3% on
the JS engines, and the automatic Wago loop ran 7–8% faster.
[M4 raw samples](results/arm64).

At 64 KiB on Ryzen, the automatic loop reached **21,903–23,895 MiB/s**
on V8 and **23,602–24,386 MiB/s** on JavaScriptCore, **1.77–1.83×**
and **1.92–1.93×** the widened loops, respectively. In a separate
pair, the handwritten 16-bit signed-shift loop ran about 8% faster
than the automatic V8 schedule. [Ryzen raw samples](results/x64).

```sh
npm run build:transform
arch=arm64
for engine in v8 jsc wago; do
  sh corpora/frame-blend/build-signed.sh "$arch-$engine"
done
out="build/frame-blend-signed/results-$arch"
for engine in v8 jsc wago; do
  python3 ~/benchmark-lock.py --wait --owner "as-simd: signed midpoint $engine" -- \
    sh corpora/frame-blend/measure-signed.sh "$arch-$engine" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
done
node corpora/frame-blend/report-signed.mjs build/twitter.min.json "$out"
```

Use the [pinned payload](../README.md#build-the-24-standalone-programs)
and [Wago stream runner](../stream-order#reproduce). Use `arch=x64`
on the Ryzen host. Run `sh corpora/frame-blend/build.sh` for the
unsigned SIMD and handwritten profiles.

The floor-rounded rule recognizes the widening loop without the
addition of one. It complements both inputs and the result to reverse
the rounding direction, using the same three XOR instructions for the
signed case. The ARM64 V8, JavaScriptCore, and Wago profiles select it
for signed averages. Set `AS_SIMD_WIDENED_FLOOR_AVERAGE=1` to force
it for signed or unsigned averages, or `0` to disable it. Set
`AS_SIMD_BLEND_ROUND=0` and
`AS_SIMD_BLEND_DIR=build/frame-blend-floor` when building and measuring
the floor-rounded corpus. Use the same module directory when reporting
the results.

At 64 KiB on M4 Max, signed floor rounding reached **38,969–39,866 MiB/s**
on V8, **41,088–41,171 MiB/s** on JavaScriptCore, and
**20,980–21,081 MiB/s** on Wago. These rates were **1.45×**, **2.06–2.07×**,
and **1.42–1.43×** the widened loops. On Wago the automatic loop
also beat handwritten signed-shift arithmetic by 6–7%.
[M4 floor-rounded samples](results/arm64-floor).
