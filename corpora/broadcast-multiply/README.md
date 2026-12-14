# Packed halfword gain and bias

The optimizer recognizes wrapping `i16x8.mul` with a uniform coefficient from `i16x8.splat`. It separates alternating halfwords into two groups. Each product plus a 16-bit bias fits in a 32-bit slot, so one 64-bit multiplication and addition handle two products at a time. The optimizer masks and combines the slots to recover the wrapping result. For `a - b * gain`, it uses `a` as the bias and negates the coefficient modulo 65536. It retains the order of the original loads and preserves the high-word scratch values on traps.

With SIMD disabled, `AS_SIMD_WORD_ARITHMETIC=1` selects the rewrite on `x64` and `arm64`. Set `AS_SIMD_WORD_BROADCAST_MULTIPLY=off` to disable it. The benchmark's `0` profile keeps the same scalar capture rules to isolate the arithmetic. Profiles `1`, `affine` and `residual` add uniform multiplication, uniform bias fusion and vector bias fusion respectively.

## Throughput

All values are MiB/s at 64 KiB. The plain SIMD run pairs that module with the original SWAR lowering. The other two columns come from the final fusion comparison. Each value combines medians from fresh processes with the module order reversed. Ryzen JS snapshots show concurrent Rust compilation. The M4 was on battery with VM and indexing activity.

| Engine | Workload | Plain SIMD | SWAR control | Optimized SWAR |
| --- | --- | ---: | ---: | ---: |
| Ryzen V8 | PCM gain and bias | 28,916 | 3,231 | 7,921 |
| Ryzen JavaScriptCore | PCM gain and bias | 32,510 | 3,745 | 9,436 |
| Ryzen Wago | PCM gain and bias | 14,345 | 2,923 | 6,270 |
| M4 V8 | PCM gain and bias | 56,295 | 6,507 | 14,128 |
| M4 JavaScriptCore | PCM gain and bias | 58,391 | 9,134 | 18,351 |
| Ryzen V8 | Color residual | 25,163 | 3,826 | 7,931 |
| Ryzen JavaScriptCore | Color residual | 26,843 | 3,733 | 7,681 |
| Ryzen Wago | Color residual | 16,073 | 3,613 | 5,899 |
| M4 V8 | Color residual | 47,502 | 6,600 | 11,950 |
| M4 JavaScriptCore | Color residual | 46,804 | 7,378 | 12,724 |

At 1 MiB on Ryzen, gain and bias reached 7,929 MiB/s in V8 and 9,452 in JavaScriptCore, up from 3,102 and 4,264. The corresponding color residual rates were 7,857 and 7,647 MiB/s, up from 3,786 and 3,765. The standalone gain loop and all intermediate profiles are in the receipts. [Ryzen V8](../results/broadcast-multiply-x64-residual-node-forward.jsonl), [Ryzen JavaScriptCore](../results/broadcast-multiply-x64-residual-bun-forward.jsonl), [Ryzen Wago](../results/broadcast-multiply-x64-residual-wago-forward.jsonl), [M4 V8](../results/broadcast-multiply-arm64-residual-node-forward.jsonl), [M4 JavaScriptCore](../results/broadcast-multiply-arm64-residual-bun-forward.jsonl).

## Reproduce

Build from the repository root with the [pinned compiler and payload](../README.md#build-the-24-standalone-programs). Substitute `arm64` on the M4. The build checks against plain SIMD, exhaustively tests all 65,536 gain values against a scalar oracle, and checks overlapping writes and scratch words after traps.

```sh
npm run build:transform
sh corpora/broadcast-multiply/build.sh x64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed affine products' -- \
  sh corpora/broadcast-multiply/measure.sh x64 build/corpora/broadcast-multiply/x64 \
  build/twitter.min.json build/broadcast-multiply/results
node corpora/broadcast-multiply/report.mjs x64 build/twitter.min.json build/broadcast-multiply/results
```

Append `'native residual' 1048576` to the measure command for the 1 MiB sweep. For Wago, build the [stream benchmark runner](../stream-order#reproduce) and add `broadcast-multiply` as its final argument. Save the two outputs as `broadcast-multiply-x64-residual-wago-forward.jsonl` and `broadcast-multiply-x64-residual-wago-reverse.jsonl`. Use `broadcast-multiply-before-residual` to reproduce the four-profile capture.

## Fused constant shifts

The ARM64 SWAR speed profiles for V8, JavaScriptCore, and Wago fold
an immediate halfword shift into the mask that selects the valid
portions of each product when broadcast multiplication is enabled.
Set `AS_SIMD_WORD_BROADCAST_SHIFT=0` to disable the fusion, or set it to
`1` to test the same rewrite on other targets. It handles
plain multiplications, affine gains, and vector residuals with left,
logical right, and arithmetic right shifts. The matcher also recognizes
a coefficient splatted into an unshadowed `const` before the loop. It
retains the narrowing at 16 bits and preserves the final scratch values.

In ARM64-target Wasm, the wrapping gain and quantization loop drops
from nine `i64.mul` and 27 `i64.and` instructions to five and nine.
The checker covers every 16-bit coefficient, all 16 masked shift
distances, and the stores and scratch values visible after a trap.
The build compares the automatic profile byte for byte with the
explicitly selected profile.

### ARM64 shift throughput

The M4 Max ran both module orders at 64 KiB and 1 MiB using the
pinned Twitter payload. These rates are input MiB/s at 1 MiB.
V8 and JavaScriptCore pair the fused module separately with each
control. The fused rate and multiplier use the pair against the
unfused optimizer. Wago measures all four in the same pair of runs.

| Engine | Kernel | Plain SIMD | Direct polyfill | Unfused SWAR | Fused SWAR | Fused vs. unfused |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| V8 | Gain and quantize | 53,775 | 110 | 6,823 | 15,303 | 2.21× |
| JavaScriptCore | Gain and quantize | 51,007 | 136 | 8,163 | 16,173 | 1.98× |
| Wago | Gain and quantize | 24,547 | 89 | 6,402 | 10,926 | 1.71× |
| V8 | Residual and signed shift | 35,277 | 91 | 7,892 | 8,117 | 1.04× |
| JavaScriptCore | Residual and signed shift | 34,157 | 114 | 9,152 | 9,357 | 1.03× |
| Wago | Residual and signed shift | 19,615 | 71 | 6,300 | 6,866 | 1.09× |
| V8 | Gain and left shift | 52,419 | 140 | 14,756 | 16,230 | 1.08× |
| JavaScriptCore | Gain and left shift | 50,466 | 149 | 17,256 | 19,166 | 1.11× |
| Wago | Gain and left shift | 24,514 | 103 | 12,032 | 13,468 | 1.12× |

At 64 KiB, the gain and quantization loop improved by 1.70–2.05×
over the unfused optimizer. Plain SIMD led all three kernels at both
sizes. Background VM activity, compiler builds, and a Wago verification
test show up in the AC-powered capture. The smallest differences are
sensitive to that interference.
[Per-kernel rates](../results/broadcast-shift-arm64-summary.jsonl),
[raw samples and host snapshots](../results/broadcast-shift-arm64.tar.gz).

```sh
npm run build:transform
node corpora/broadcast-multiply/check-shifts.mjs
for engine in v8 jsc wago; do
  sh corpora/broadcast-multiply/build-shifts.sh arm64 "$engine"
done
root=build/corpora/broadcast-shift
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build" corpora/stream-order/wago.go
out="$root/results"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: packed gain and shift fusion' -- sh -eu -c '
  for size in 65536 1048576; do
    sh corpora/broadcast-multiply/measure-shifts.sh arm64 build/twitter.min.json "$1" "$2" "$size"
  done
' sh "$out" "$root/wago-build/wago"
node corpora/broadcast-multiply/report.mjs arm64 build/twitter.min.json "$out" shifts
```

To replay the archived rates, extract the raw samples and pass their
directory as `"$out"`. The reporter checks the rebuilt module hashes
and the payload hash against the receipts.
