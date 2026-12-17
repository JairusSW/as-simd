# Packed comparison masks

These five AssemblyScript kernels compare widened lanes and pack the
resulting masks into the original lane width. They cover PCM channel
limits, per-channel pixel keys, unsigned tests of sign-extended pixel
flags, and comparisons between a signed adjustment and an unsigned
reference.

The tuned native SIMD profiles for V8, JavaScriptCore, and Wago on ARM64
and x64 enable the packed mask fold by default. Set
`AS_SIMD_EXTENDED_NARROW_MASKS=0` to disable it, or set it to `1` to
enable it in other optimized builds. The native pass combines the two comparisons at the original lane
width. It packs per-lane constants and handles thresholds outside the
input range. It can also remove an exact integer-to-float conversion as
part of the same rewrite. The SIMD-free transform folds mixed signed
and unsigned comparisons before lowering the resulting narrow comparison
and sign mask to integer words.

## Measurements

Each range covers the two buffer alignments at 1 MiB. The native columns
use the geometric mean across all five kernels. The SWAR columns use the two
mixed-sign kernels because those are the ones the new word pass changes.

| Host | Runtime | Native vs. stock SIMD | Native vs. control | Native vs. handwritten | SWAR vs. control | SWAR vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 1.95–2.11× | 1.21–1.31× | 1.20–1.27× | 1.06× | 2.42–2.43× |
| M4 Max | JavaScriptCore | 1.39–1.56× | 1.31–1.35× | 0.97–1.07× | 1.11× | 2.46–2.47× |
| M4 Max | Wago | 1.62–1.86× | 1.29–1.47× | 1.40–1.60× | 1.25× | 2.37× |
| Ryzen 9 5950X | V8 | 2.37–2.41× | 1.25–1.33× | 1.39–1.43× | 1.11–1.13× | 2.40–2.45× |
| Ryzen 9 5950X | JavaScriptCore | 1.41–1.56× | 1.22–1.34× | 1.09–1.14× | 1.13–1.16× | 2.41× |
| Ryzen 9 5950X | Wago | 2.31–2.35× | 1.58–1.62× | 1.59–2.16× | 1.22–1.23× | 2.36–2.40× |

For aligned 1 MiB buffers, V8's native `signedPixelFlags` rose from
16,592 to 53,632 MiB/s, a paired speedup of 3.20×. Wago's native
`pcmChannelLimits` rose from 21,904 to 54,315 MiB/s, or 2.48×.
On Ryzen, V8 ran that PCM kernel at 34,431 MiB/s, up from 8,265
MiB/s and 4.15× in the paired comparison. The timed SWAR modules box
both loaded vectors in the mixed-sign kernels. Their rates ranged from
231 to 349 MiB/s on M4 and from 96 to 205 MiB/s on Ryzen.

The six tuned native defaults reproduce the measured Wasm byte for byte.
Enabling the rule left all 18 builds of the existing 24-program cohort
byte-identical to their disabled controls.

[M4 native aligned](results/arm64-phase-0.md) ·
[M4 native shifted](results/arm64-phase-1.md) ·
[M4 SWAR aligned](results/swar/arm64-phase-0.md) ·
[M4 SWAR shifted](results/swar/arm64-phase-1.md).

[Ryzen native aligned](results/x64-phase-0.md) ·
[Ryzen native shifted](results/x64-phase-1.md) ·
[Ryzen SWAR aligned](results/swar/x64-phase-0.md) ·
[Ryzen SWAR shifted](results/swar/x64-phase-1.md) ·
[Raw samples and hashes](results).

## SIMD-free captured shifts

The SWAR transform can shift an operand directly when both of its words
are already in locals. This lets the mixed-sign comparison loops retain
their loaded operands as integer words throughout the loop. Both mixed
kernels now emit allocation-free loops on the three Ryzen engine profiles.
The `control` build uses `AS_SIMD_WORD_CAPTURED_SHIFTS=0` to reproduce
the previous lowering. Both SWAR builds still use the packed mask fold.
Capturing the shift inputs left the existing 24-program cohort byte-identical
across all six ARM64 and x64 SWAR profiles. The Ryzen runner uses Wago at
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and Go 1.27.1.

At 1 MiB on Ryzen, these ranges cover aligned buffers and buffers shifted
by one byte. Speedups are geometric means across the two mixed-sign
kernels.

| Runtime | vs. boxed SWAR | Share of stock SIMD throughput |
| --- | ---: | ---: |
| V8 | 18.09–18.10× | 13–17% |
| JavaScriptCore | 19.85–21.17× | 22–23% |
| Wago | 24.78–25.47× | 34–36% |

Wago's aligned `lumaMixedGate` rose from 108 to 2,604 MiB/s, a
paired speedup of 26.37×. JavaScriptCore reached 3,667 MiB/s on that
kernel with aligned buffers.
[Aligned results](results/captured-shifts/x64-phase-0.md) ·
[Shifted results](results/captured-shifts/x64-phase-1.md) ·
[Raw samples and hashes](results/captured-shifts).

```sh
arch=x64
atock -t build -- sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: captured SWAR shifts' -e 2m -- \
  sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" captured-shifts
```

## Combining the comparison and sign override

The x64 SWAR profiles for V8, JavaScriptCore, and Wago enable both the
mixed-sign ordered fold and the lane flag override by default. Set
`AS_SIMD_WORD_REPAIRED_COMPARE=0` to keep the sign override separate,
or `1` to enable flag fusion in other optimized SWAR profiles. The
fused rule applies an ordered comparison's sign override to the
lane flags before expanding them into full masks.
It uses one guarded packed subtraction per word. The two mixed-sign
Ryzen loops went from 50 to 20 and from 46 to 22 static i64 Boolean,
subtraction, and shift instructions, respectively. The oracle checks
all 32 ordered mixed-sign shapes with the fusion enabled and also
checks that the eight equality and inequality shapes are unaffected.
All three x64 defaults reproduce the timed modules byte for byte.
The 24-program cohort stayed byte-identical across all six ARM64 and
x64 SWAR profiles.

On the Ryzen 9 5950X, the geometric mean across both kernels at 1 MiB
improved against the allocation-free SWAR control in both buffer
layouts. The control performs the compare and sign override separately.

| Runtime | vs. separate SWAR operations | Share of stock SIMD throughput |
| --- | ---: | ---: |
| V8 | 1.82–1.92× | 24–31% |
| JavaScriptCore | 1.94–2.10× | 46–47% |
| Wago | 1.89–1.91× | 56–61% |

JavaScriptCore's aligned PCM kernel rose from 3,349 to 7,423 MiB/s,
a paired gain of 2.22×. Wago's aligned PCM kernel rose from 2,346 to
4,891 MiB/s, a paired gain of 2.09×.
[Aligned results](results/repaired-compare/x64-phase-0.md) ·
[Shifted results](results/repaired-compare/x64-phase-1.md) ·
[Raw samples and hashes](results/repaired-compare).

```sh
arch=x64
atock -t build -- env AS_SIMD_CAPTURE_REPAIRED_COMPARE=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: repaired comparison flags' -e 1m -- \
  env AS_SIMD_CAPTURE_REPAIRED_COMPARE=1 sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" repaired-compare
atock -t test -- env AS_SIMD_CAPTURE_REPAIRED_COMPARE=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh verify "$arch"
```

## Per-lane limits

The SIMD-free cutoff experiment builds three additional kernels from
[`packed-limits.ts`](packed-limits.ts). They cover signed PCM thresholds
outside the input range, impossible pixel keys, and unsigned comparisons
against bounds in the gap created by sign extension. The tuned x64 SWAR
profiles for V8, JavaScriptCore, and Wago pack the cutoffs and any
constant result masks before lowering comparisons to integer words.
Set `AS_SIMD_WORD_PACKED_LIMITS=0` to disable the rule or `1` to enable
it in other SIMD-free profiles. All three x64 defaults reproduced the
timed modules byte for byte. The 24-program cohort stayed byte-identical
across all six ARM64 and x64 SWAR profiles.

At 1 MiB on Ryzen, the geometric means across the three kernels varied
with buffer alignment as follows.

| Runtime | vs. previous SWAR | Share of stock SIMD throughput |
| --- | ---: | ---: |
| V8 | 5.68–6.22× | 63–66% |
| JavaScriptCore | 6.15–6.67× | 38–39% |
| Wago | 8.07–8.74× | 43% |

Wago's aligned 64 KiB pixel flag kernel reached 6,511 MiB/s, up from
439 MiB/s and 15.08× faster in the paired comparison. JavaScriptCore
reached 10,696 MiB/s on the same kernel at 1 MiB.
[Aligned results](results/packed-limits/x64-phase-0.md) ·
[Shifted results](results/packed-limits/x64-phase-1.md) ·
[Raw samples and hashes](results/packed-limits).

```sh
arch=x64
atock -t build -- env AS_SIMD_CAPTURE_PACKED_LIMITS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: packed cutoff masks' -e 90s -- \
  env AS_SIMD_CAPTURE_PACKED_LIMITS=1 sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" packed-limits
atock -t test -- env AS_SIMD_CAPTURE_PACKED_LIMITS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh verify "$arch"
```

## Exact halfword-to-f32 comparisons

The tuned x64 SWAR profiles for V8, JavaScriptCore, and Wago fold
comparisons of converted halfwords against constant f32 bounds.
Set `AS_SIMD_WORD_PACKED_FLOAT_LIMITS=0` to disable the rule or `1`
to enable it in other SIMD-free profiles. The transform rounds each
literal to f32, then uses the integer ceiling or floor appropriate
to the comparison. Fractional equality limits become fixed lane
results. The exactness guard requires signed conversions for
sign-extended inputs because unsigned conversions can round their
large 32-bit encodings.

[`float-limits.ts`](float-limits.ts) covers signed PCM thresholds,
unsigned channel keys, and splatted cutoffs. The oracle exercises
every halfword at fractional bounds, range endpoints, signed zero,
infinities, and NaN. It also checks the emitted Wasm and memory
boundary behavior for the AssemblyScript fixtures.
All three x64 defaults reproduced the timed modules byte for byte.
The 24-program cohort stayed byte-identical across all six ARM64 and
x64 SWAR profiles with the f32 cutoff rule enabled by default on x64.

At 1 MiB on Ryzen, the geometric means of the three kernels across
the two alignments were:

| Runtime | vs. previous SIMD-free lowering | Share of stock SIMD throughput |
| --- | ---: | ---: |
| V8 | 155–247× | 61–62% |
| JavaScriptCore | 169–308× | 52–53% |
| Wago | 163–249× | 47–64% |

The previous V8 loops and their generated helpers contained seven
allocation call sites per kernel. The new loops use integer words and
avoid vector allocations. JavaScriptCore's aligned 64 KiB flag kernel
rose from 23 to 9,267 MiB/s, a paired gain of 400.57× over its previous
SIMD-free lowering.
[Aligned results](results/float-limits/x64-phase-0.md) ·
[Shifted results](results/float-limits/x64-phase-1.md) ·
[Raw samples and hashes](results/float-limits).

```sh
arch=x64
atock -t build -- env AS_SIMD_CAPTURE_FLOAT_LIMITS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: exact f32 cutoffs' -e 90s -- \
  env AS_SIMD_CAPTURE_FLOAT_LIMITS=1 sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" float-limits
atock -t test -- env AS_SIMD_CAPTURE_FLOAT_LIMITS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh verify "$arch"
```

## Comparing two halfword inputs converted to f32

The tuned x64 SWAR profiles for V8, JavaScriptCore, and Wago also fold comparisons between two runtime inputs when both conversions preserve every halfword value. The transform compares the original integer lanes and adjusts the mask for mixed signedness. `AS_SIMD_WORD_FLOAT_PAIRS=0` disables the rule, and `AS_SIMD_WORD_FLOAT_PAIRS=1` enables it in other SIMD-free profiles.

[`float-pairs.ts`](float-pairs.ts) covers PCM channel limits, unsigned pixel keys, and mixed-sign pixel masks. The oracle checks all six comparisons, swaps operand order in the upper half, and compares unaligned accesses and boundary traps with stock SIMD.

At 1 MiB on Ryzen, the geometric mean across the three kernels was:

| Runtime | Speedup vs. previous SWAR, aligned / shifted | Stock SIMD throughput, aligned / shifted |
| --- | ---: | ---: |
| V8 | 5.65× / 5.95× | 31% / 40% |
| JavaScriptCore | 7.03× / 6.53× | 84% / 81% |
| Wago | 8.31× / 7.54× | 55% / 72% |

The aligned JavaScriptCore pixel-key kernel went from 907 to 8,202 MiB/s against the previous SWAR lowering. [Aligned results](results/float-pairs/x64-phase-0.md) · [Shifted results](results/float-pairs/x64-phase-1.md) · [Raw samples and hashes](results/float-pairs).

```sh
arch=x64
atock -t build -- env AS_SIMD_CAPTURE_FLOAT_PAIRS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: runtime f32 halfword comparisons' -e 90s -- \
  env AS_SIMD_CAPTURE_FLOAT_PAIRS=1 sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" float-pairs
atock -t test -- env AS_SIMD_CAPTURE_FLOAT_PAIRS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh verify "$arch"
```

## Halfword comparisons with SIMD enabled

The native optimizer removes both conversions before combining the two
halves into one `i16x8` mask. The tuned x64 V8, JavaScriptCore, and Wago
profiles enable the mixed-sign rule by default. Set
`AS_SIMD_NATIVE_FLOAT_PAIRS=1` to include same-sign pairs, `mixed` to
enable only mixed-sign pairs, or `0` to disable the rule. The rule
handles high-half comparisons with reversed operands and uses the
existing sign-mask repair for mixed signedness. It checks that both
halves read the same original vectors and preserves the low half's
operand evaluation order. Reinterpreting a sign-extended value as
unsigned before converting to f32 can round, so those pairs stay on
the floating-point path.

The SIMD capture uses the same three kernels as the SWAR capture.
It compares the automatic build with stock SIMD, the existing native
optimizer with this rule disabled, and [handwritten halfword SIMD](float-pairs-hand.ts).

At 1 MiB on the Ryzen 9 5950X, the geometric means across the three
kernels were:

| Runtime | vs. stock SIMD | vs. previous optimizer | vs. handwritten SIMD |
| --- | ---: | ---: | ---: |
| V8 | 1.66–1.75× | 1.01–1.06× | 1.01–1.03× |
| JavaScriptCore | 3.04–3.09× | 1.02–1.06× | 1.03–1.08× |
| Wago | 3.03–3.13× | 1.18–1.19× | 1.43–2.03× |

Each range covers aligned buffers and buffers shifted by one byte. Wago's
aligned `signedPixelFlags` went from 12,705 to 19,802 MiB/s against the
previous optimizer. At 64 KiB, the same-sign Wago kernels lost 3–8% in
the measured pairs. The mixed-sign default keeps the previous code for
those two kernels and matches the measured mixed-sign kernel.
[Aligned results](results/native-float-pairs/x64-phase-0.md) ·
[Shifted results](results/native-float-pairs/x64-phase-1.md) ·
[Raw samples and hashes](results/native-float-pairs).

The capture used Node 26.4.0, Bun 1.4.0, and Wago `227dfd64` built
with Go 1.27.4. All variants used the same input bytes and both
execution orders on logical CPU 2.

```sh
arch=x64
atock -t build -- env GOTOOLCHAIN=go1.27.4 AS_SIMD_CAPTURE_NATIVE_FLOAT_PAIRS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh build "$arch"
atock -t bench -d 'as-simd: native halfword comparisons' -e 90s -- \
  env AS_SIMD_CAPTURE_NATIVE_FLOAT_PAIRS=1 sh corpora/extended-narrow-masks/capture-shifts.sh measure "$arch"
sh corpora/div-compare/archive.sh "$arch" native-float-pairs
atock -t test -- env AS_SIMD_CAPTURE_NATIVE_FLOAT_PAIRS=1 \
  sh corpora/extended-narrow-masks/capture-shifts.sh verify "$arch"
```

## Reproduce the original comparison

```sh
arch=arm64
out=build/extended-narrow-masks/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/extended-narrow-masks/check-rule.mjs
  bun corpora/extended-narrow-masks/check-rule.mjs
  node corpora/extended-narrow-masks/check-word.mjs
  sh corpora/div-compare/run.sh build "$1" extended-narrow-masks
  sh corpora/div-compare/run.sh verify "$1" extended-narrow-masks
  AS_SIMD_MASK_SWAR_CAPTURE=1 sh corpora/div-compare/run.sh modules "$1" extended-narrow-masks
  mkdir -p "$2/swar/runner"
  cp "$2/runner/wago" "$2/swar/runner/wago"
' sh "$arch" "$out"
atock -t bench -d 'as-simd: packed comparison masks' -e 3m -- \
  sh corpora/extended-narrow-masks/capture.sh "$arch"
sh corpora/div-compare/archive.sh "$arch" extended-narrow-masks
AS_SIMD_MASK_SWAR_CAPTURE=1 sh corpora/div-compare/archive.sh "$arch" extended-narrow-masks
```

Use `arch=x64` on AMD64. The build needs the AssemblyScript dependencies,
Node, Bun, Go, wasm-tools, and the Wago checkout selected by `WAGO_DIR`.
The native oracle checks 80 instruction shapes and covers all byte pairs,
representative halfwords, live operands, and trapping loads. The SWAR
oracle checks stock SIMD parity and emitted rewrites for 40 mixed-sign
shapes. The build
also checks overlap, unaligned accesses, and memory boundaries.

Each capture uses V8, JavaScriptCore, and Wago with buffers of 64 KiB and
1 MiB, both aligned and shifted by one byte. The stock build uses native
SIMD in both captures. The control, handwritten, and automatic builds
all use the mode of the capture. The native control can lower exact
integer-to-float comparisons on their own. The native automatic build
uses the combined rule for the PCM channel comparison.
