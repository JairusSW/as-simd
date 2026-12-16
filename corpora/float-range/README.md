# Integer range fusion for floating-point gates

The optimizer can fuse two ordered comparisons on the same FP32 or
FP64 value. For a window within either sign, the IEEE bit
patterns form a contiguous interval. Subtracting its first bit pattern
and comparing the unsigned distance with its span replaces the two
comparisons and the mask intersection. For a symmetric window, the
transform clears the sign bit and compares the remaining magnitude.
NaNs fail both tests. A symmetric window includes both signed zeros,
and strict bounds advance to the next eligible encoding.

The ARM64 and x64 native speed profiles enable the scalar rewrite for
V8, JavaScriptCore, and Wago. Set `AS_SIMD_FLOAT_RANGES=1` to opt into
vector ranges too, or set `AS_SIMD_FLOAT_RANGES=0` to disable the pass.
Builds without Wasm SIMD also accept the explicit opt-in.

The rule can run on SIMD masks or scalar booleans. The block gain
fixture moves its scalar validity check to general-purpose integer
operations while its per-lane gain still uses SIMD floating-point
multiplication. The other fixtures exercise same-sign FP32, symmetric
FP32, and reversed-axis FP64 intervals.

The Wasm oracle covers strict and inclusive bounds, reversed operand
and evaluation order, opposite signs in different lanes, infinities,
NaNs, zeros, and trapping loads. The corpus compares stock AS SIMD,
the matched as-simd control, a handwritten integer range check, and
the automatic pass.

```sh
arch=arm64
out=build/float-range/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/float-range/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" float-range
' sh "$arch"
atock -t bench -d 'as-simd: integer checks around floating-point work' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" float-range
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" float-range
```

Use `arch=x64` on AMD64. Phase 0 aligns the buffers and phase 1 shifts
them by one byte. The archive script checks the reports by replaying
the captured samples against the original input and module hashes.

## Block gain results

These 1 MiB rates are from direct pairs against stock AssemblyScript
SIMD. The automatic gate uses one integer load, subtraction, and
comparison alongside the SIMD multiplication and select.

| Host | Runtime | Aligned MiB/s | Aligned vs. stock | Shifted MiB/s | Shifted vs. stock |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 36,782 | 1.62× | 34,000 | 1.57× |
| M4 | JavaScriptCore | 38,498 | 1.40× | 37,066 | 1.28× |
| M4 | Wago | 20,154 | 1.54× | 20,081 | 1.54× |
| Ryzen 9 5950X | V8 | 22,100 | 2.08× | 19,060 | 1.93× |
| Ryzen 9 5950X | JavaScriptCore | 22,092 | 1.87× | 18,635 | 1.68× |
| Ryzen 9 5950X | Wago | 12,843 | 1.85× | 12,318 | 1.72× |

Across both sizes, all 24 block gain cases beat stock SIMD, the
matched control, and the handwritten implementation. Eighteen reached
1.5× stock SIMD. The other three kernels use vector range checks and
averaged 1.06× the matched control across 72 cases. Their gains varied
by engine and layout, so vector range fusion remains opt-in.
[Per-kernel results and raw samples](results/).

`sh corpora/div-compare/run.sh verify "$arch" float-range` compares the
default function bodies with the measured automatic block gain and
the corresponding control functions.
