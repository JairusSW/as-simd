# Comparisons between two converted integers

The SIMD speed profiles for V8, JavaScriptCore, and Wago on ARM64
and x64 compare two integer inputs directly when their floating-point
conversions are exact. Set `AS_SIMD_INT_FLOAT_PAIRS=0` to disable
the rule or `AS_SIMD_INT_FLOAT_PAIRS=1` to enable it in other speed
profiles. All 32-bit integers
are exact in f64. For f32, the transform recognizes bounded sources
such as narrow loads, shifts, and masks. Mixed signedness is supported
when both inputs fit one common integer ordering. The rule preserves
operand evaluation order and checks the conversion's lane width.

The five AssemblyScript kernels cover a PCM threshold, signed pixel
adjustments against an unsigned reference, packed 24-bit depth,
coordinates in a double-precision path, and a scalar clock comparison
alongside a SIMD gain. The oracle exercises all six relations, both
operand orders, rounding boundaries, mismatched SIMD lane shapes,
and traps in either operand.

## Measurements

The table shows geometric means across the five kernels at 1 MiB.
Each range covers aligned buffers and buffers shifted by one byte.
The control uses the transform with cast-pair folding disabled.

| Host | Runtime | vs. stock SIMD | vs. control | vs. handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.09× | 1.06–1.09× | 1.03–1.04× |
| M4 Max | JavaScriptCore | 1.06–1.12× | 1.07–1.08× | 1.03–1.08× |
| M4 Max | Wago | 1.31–1.34× | 1.09–1.10× | 1.23–1.25× |
| Ryzen 9 5950X | V8 | 1.90–1.95× | 1.79–1.84× | 1.16–1.20× |
| Ryzen 9 5950X | JavaScriptCore | 1.54–1.60× | 1.46–1.53× | 1.16–1.19× |
| Ryzen 9 5950X | Wago | 1.74–1.84× | 1.38× | 1.40–1.63× |

With aligned 1 MiB buffers on Ryzen V8, `timestampBlend` rose
from 3,967 to 15,858 MiB/s against stock SIMD. The matched
control ran at 4,011 MiB/s, and the automatic build reached
15,905 MiB/s in that pair. The emitted Wasm compares timestamps
with an integer instruction alongside the existing vector multiply.

For `fixedDepth` on the same Ryzen layout, the automatic JavaScriptCore
build reached 22,298 MiB/s and the Wago build reached 18,319 MiB/s
in their stock SIMD pairs. Those rates were 1.93× and 2.24× stock
SIMD, respectively.

The default profiles emit byte-for-byte copies of the measured
automatic Wasm. Enabling the rule leaves all 18 builds of the
existing 24-program cohort identical to their disabled controls.

[Aligned M4](results/arm64-phase-0.md) · [Shifted M4](results/arm64-phase-1.md) ·
[Aligned Ryzen](results/x64-phase-0.md) · [Shifted Ryzen](results/x64-phase-1.md) ·
[Raw captures and hashes](results).

## Reproduce

```sh
arch=arm64
out=build/int-float-pairs/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/int-float-pairs/check-rule.mjs
  bun corpora/int-float-pairs/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" int-float-pairs
' sh "$arch"
atock -t bench -d 'as-simd: exact dynamic gates' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" int-float-pairs
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" int-float-pairs
```

Use `arch=x64` on AMD64. The capture compares stock SIMD, handwritten
SIMD, and the matched transform with cast-pair folding disabled.
It runs both module orders at 64 KiB and 1 MiB with aligned buffers
and buffers shifted by one byte.
