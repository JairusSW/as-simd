# Combining saturating render offsets

Adding a constant with saturation clips the translated input to the lane
range. Applying several such operations still gives a clipped translation.
The transform adds the offsets and tracks where the two representable
endpoints land after each stage. It uses one saturating instruction when
that reproduces both endpoints. Otherwise it can clamp the input so the
final wrapping add computes the exact result.

In the black-level program, adding 24, subtracting 32, adding 12, and
subtracting 4 gives a net offset of zero. The intermediate saturation
makes the equivalent operation a clamp to 8 through 231. The signed PCM
offset program combines a total offset of −39,000, which exceeds the
signed lane range, with an input clamp. Its final wrapping add is exact
for every input lane.

The native optimizer folds both inline expressions and chains exposed
by pointwise map fusion. The SIMD-free optimizer folds inline
expressions before lowering them to integer words. The correctness
fixture covers all byte and halfword inputs, forward and backward
overlap, and the original partial writes on a memory trap.

## ARM64 results

At 1 MiB on M4 Max, these are the matched stock-to-optimized input throughputs
in MiB/s. The native as-simd configuration includes pointwise map fusion.

| Runtime | Exposure bias | Black level | PCM offset | PCM DC recovery |
| --- | ---: | ---: | ---: | ---: |
| V8 | 17,453 → 54,155 (3.10×) | 29,686 → 48,342 (1.63×) | 29,400 → 48,409 (1.65×) | 11,597 → 48,048 (4.14×) |
| JavaScriptCore | 17,296 → 51,899 (3.00×) | 52,693 → 60,939 (1.16×) | 56,491 → 59,203 (1.05×) | 13,377 → 55,517 (4.15×) |
| Wago | 12,175 → 39,473 (3.24×) | 22,768 → 33,470 (1.47×) | 25,439 → 34,504 (1.36×) | 9,525 → 39,008 (4.10×) |

With the rest of as-simd held fixed, enabling the bias rule gained 14% for
V8 exposure and 13% for Wago exposure. PCM DC recovery gained 19% on
JavaScriptCore and 11% on Wago. V8 black level ran at 0.95× its
rule-disabled comparison. The compiled black-level and PCM-offset
functions matched the handwritten Wasm in all three profiles, with and
without SIMD. Against handwritten native SIMD, the fused exposure runs
gained 7–13% and the fused DC-recovery runs gained 3–22%.

The inline SIMD-free black-level and PCM-offset loops gained 2.01–3.19×
over the rule-disabled SWAR profile. That capture used the original
lowering for the separate SIMD-free render passes. A
[later capture](saturated-bias-map.md) measures packed fusion for those
passes.

The machine was on AC power with an active background VM and desktop
activity. Each pair used both module orders and 8 MiB of input per round.
Wago rotated all seven profiles together. The
[raw samples and hashes](saturated-bias-arm64.tar.gz) also cover 64 KiB.

## Reproduce

Use AssemblyScript 0.28.20 and the local checkout of Wago at the revision
pinned by the build script.

```sh
npm run build:transform
sh corpora/lane-clamp/saturated-threshold.sh build saturated-bias
python3 ~/benchmark-lock.py --wait --owner 'as-simd: saturating render bias timing' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure saturated-bias
node corpora/lane-clamp/report-saturated-threshold.mjs --bias
```

Set `AS_SIMD_SATURATED_BIAS=0` to isolate the rule. The build also
compiles stock SIMD, handwritten SIMD, and both SIMD-free controls.
To replay the archived results, extract the archive into
`build/saturated-bias` after building and run the reporter.
