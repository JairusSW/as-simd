# Byte dot products from ordinary SIMD

The [corpus](bytes.ts) uses signed halfword dot products after widening its
byte inputs. Two narrow results normally need two widening paths, two dot
products and a packing instruction. The transform checks that each low and
high half comes from the same byte vector, that every weight is in 0–127,
and that each adjacent pair fits in a signed halfword. Those bounds let it
use a byte dot with the same result across Relaxed SIMD implementations.
[Relaxed SIMD semantics](https://github.com/WebAssembly/relaxed-simd/blob/main/proposals/relaxed-simd/Overview.md#relaxed-integer-dot-product)

For unsigned samples and constant weights, the transform flips each sample's
sign bit and adds back 128 times the sum of the two weights. The clipped-color
control keeps its saturating narrow, since its unsigned sum can exceed 32,767.
When a signed pair dot feeds a pairwise widening add, the optimizer emits
the four-byte dot directly.

The [zlib encoder](../zlib/encode.ts) uses the same unsigned recentering
for Adler-32. It applies the weighted correction once after the grouped
loop. The ordinary sum can use unsigned widening or a second byte dot
with a constant correction, depending on the engine.

## Throughput

These rates are MiB/s of input at 64 KiB. The quantized kernels compare
plain SIMD with the automatic rewrite. The zlib row compares with the
previously selected as-simd profile. JavaScript rates combine medians from
opposite module orders, with a shared control in separate comparison pairs.

| Host and workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max signed byte pairs | 16,882 → 40,504 | 18,211 → 55,297 | 14,829 → 21,642 |
| M4 Max signed groups of four bytes | 15,961 → 39,419 | 17,004 → 59,188 | 14,224 → 19,091 |
| M4 Max unsigned pixel filter | 15,368 → 46,100 | 23,867 → 43,319 | 18,865 → 24,388 |
| M4 Max complete zlib encoder | 17,710 → 24,504 | 23,890 → 36,393 | 14,166 → 14,987 |
| Ryzen signed byte pairs | 18,048 → 37,506 | 17,559 → 38,070 | 10,183 → 1,514 |
| Ryzen signed groups of four bytes | 14,393 → 28,840 | 13,580 → 31,019 | 9,592 → 1,364 |
| Ryzen unsigned pixel filter | 14,796 → 45,125 | 23,659 → 48,162 | 13,786 → 1,535 |
| Ryzen complete zlib encoder | 13,951 → 15,016 | 13,529 → 16,420 | 10,347 → 1,333 |

The ARM64, x64 V8, and x64 JavaScriptCore profiles select byte dots
when Relaxed SIMD is enabled. Adler-32 uses both byte dots for JavaScriptCore
and the weights-only schedule for V8 and ARM64 Wago. The last column's Ryzen
rows show the forced byte-dot experiment. Wago on AMD64 selects its
standard SIMD schedule. The build compares each default against its measured
module byte for byte. Set `AS_SIMD_BYTE_DOT=0` or `AS_SIMD_ADLER_BYTE_DOT=0`
to isolate the corresponding pass.

The M4 was on AC with virtualization and desktop activity. Both 64 KiB and
1 MiB captures are archived for each host. [Paired samples](byte-results).

## Reproduce

Use the [pinned compiler and input](../README.md#build-the-24-standalone-programs)
and the [Wago stream runner](../stream-order#reproduce) built at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. The runner sets
`JSC_useWasmRelaxedSIMD=1` for Bun and records that setting. The build checks
the dot results against scalar products and checks complete zlib streams
against Node's independent inflater. The raw Adler-32 check also uses
wrapping seeds, all-255 inputs, and lengths on either side of group boundaries.

```sh
npm run build:transform
arch=arm64
sh corpora/dot/build-bytes.sh "$arch"
node corpora/zlib/check-adler-groups.mjs --byte-dots
python3 ~/benchmark-lock.py --wait --owner as-simd-byte-dots -- \
  sh corpora/dot/measure-bytes.sh "$arch" build/twitter.min.json \
  build/byte-dots/results "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/byte-dots/results
```

Use `x64` on Hub. Pass `corpora/dot/byte-results` to the report command
to verify the archived module hashes, input hash, and both sample orders.

## Standard SIMD lowering for explicit byte dots

The AMD64 Wago profile lowers explicit byte dots when it can prove each
coefficient is in 0–127. It evaluates the inputs once in order, uses two
standard halfword dot products, and then packs the pairs or combines them
into four-byte sums. When an unsigned filter uses an exact sign-bit bias and
constant correction, the transform recovers the original unsigned samples
and widens them directly.

Ryzen Wago rates are MiB/s of input at 64 KiB. The middle column is
same-source explicit Relaxed SIMD compiled with the lowering disabled.
Plain SIMD uses the original widening implementation.

| Kernel | Plain SIMD | Explicit relaxed byte dots | AMD64 Wago default |
| --- | ---: | ---: | ---: |
| Signed byte pairs | 10,147 | 1,519 | 13,897 |
| Unsigned pixel filter | 13,914 | 1,534 | 19,804 |
| Signed groups of four bytes | 9,531 | 1,365 | 12,420 |

The default uses packing and pairwise widening for the four-byte sum.
The shuffle alternative was slower for that kernel on both hosts under
Wago. The build validates the fully lowered modules with Relaxed SIMD
disabled and checks execution order, overlap, and stores before traps.
Set `AS_SIMD_STRICT_BYTE_DOTS=0` to isolate the default. Use `pack` or
`shuffle` to select either layout explicitly.
[Static lowering samples](strict-results).

The optional `AS_SIMD_STRICT_BYTE_DOTS=guard` path checks the weight
vector's sign bits when there is no static bound. It evaluates the
original instruction for vectors that have a sign bit set. The guard
corpus derives two inputs from the pinned Twitter fixture, with every
high bit cleared in one input and set in the other. At 64 KiB on AMD64
Wago, the guard raised byte-pair throughput from 1,515 to 11,169 MiB/s
and four-byte throughput from 1,325 to 9,295 MiB/s for nonnegative
weights. With every weight's sign bit set, the comparisons were
1,521 → 1,469 and 1,333 → 1,332 MiB/s. V8, JavaScriptCore, and ARM64
Wago favored the original instruction. The guard remains opt-in.
[Guard measurements](guarded-results).

```sh
npm run build:transform
arch=x64
sh corpora/dot/build-strict.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner as-simd-strict-dots -- \
  sh corpora/dot/measure-strict.sh "$arch" build/twitter.min.json \
  build/strict-byte-dots/results "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/strict-byte-dots/results

sh corpora/dot/guarded.sh build build/twitter.min.json "$arch"
python3 ~/benchmark-lock.py --wait --owner as-simd-guarded-dots -- \
  sh corpora/dot/guarded.sh measure build/guarded-byte-dots/results "$WAGO_STREAM_RUNNER" "$arch"
for payload in nonnegative sign-bit; do
  node corpora/stream-cursors/report-tiles.mjs "build/guarded-byte-dots/$payload.bin" \
    "build/guarded-byte-dots/results/$payload"
done
```

## Packed constant coefficients with SIMD disabled

The [same-source programs](constant.ts) cover two-tap stereo and contrast
filters, asymmetric coefficients, four-tap accumulation, and an unsigned
pixel filter expressed with standard SIMD. The [handwritten SWAR
programs](constant-hand.ts) use separate masks and integer word operations.

The transform groups byte positions that share a coefficient and uses
one integer multiply across several independent result lanes. A two-tap
sum is at most 64,770 after recentering signed bytes, so it fits in 16
bits without carrying into its neighbor. For signed input, the transform
subtracts the bias with a per-lane borrow guard. The unsigned pixel rule
also proves that the original signed narrow cannot clip.

These are MiB/s of input at 64 KiB for the unsigned pixel filter.
Both SIMD builds enable SIMD, and the tuned column applies the native
as-simd transform. The other three modules validate with SIMD disabled.

| Host and runtime | Plain SIMD | Tuned SIMD | Direct polyfill | Handwritten SWAR | Automatic SWAR |
| --- | ---: | ---: | ---: | ---: | ---: |
| Ryzen V8 | 19,735 | 43,145 | 1,375 | 12,181 | 12,188 |
| Ryzen JavaScriptCore | 22,046 | 40,514 | 1,385 | 11,931 | 11,790 |
| Ryzen Wago | 14,277 | 20,951 | 1,147 | 10,069 | 9,551 |
| M4 Max V8 | 19,547 | 41,969 | 2,524 | 18,485 | 18,423 |
| M4 Max JavaScriptCore | 23,825 | 44,320 | 2,777 | 21,162 | 9,225 |
| M4 Max Wago | 18,518 | 24,274 | 1,919 | 13,291 | 13,149 |

Across both input sizes and all five kernels, the automatic rule gained
1.10–8.72× over the existing packed-word profile, with a minimum of
1.18× on M4 and 1.10× on Ryzen. Tuned native SIMD had the highest
throughput in every 64 KiB comparison. JavaScript rates combine medians
from opposite orders, with a separate comparison pair for each module
and a shared packed-word control. The M4 was on AC with background VM
and desktop activity. [Raw samples](constant-results).

The SIMD-free packed arithmetic profile selects this rule with
`AS_SIMD_WORD_ARITHMETIC=1`. Set `AS_SIMD_WORD_BYTE_DOT=0` to isolate it.
The build checks exact scalar output, partial writes before traps,
and the published scratch values for overlapping buffers and edge accesses.

```sh
npm run build:transform
arch=x64
sh corpora/dot/build-constant.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner as-simd-constant-byte-dots -- \
  sh corpora/dot/measure-constant.sh "$arch" build/twitter.min.json \
  build/constant-byte-dots/results "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json corpora/dot/constant-results
```

Use `arm64` on Apple Silicon. The report accepts the output directory to
verify a fresh capture or the archived directory as shown.

### Signed coefficients in strict byte dots

With SIMD disabled, the packed arithmetic profile combines byte
widening, dot products, and signed narrowing from ordinary AssemblyScript
SIMD source. It packs four results in each GP word. Complementing
the bytes with negative weights lets both signs share the same packed
multiplication when their magnitudes match. The packed path requires
each result to fit in `i16`, which preserves saturation for larger
weights. Negative second operands in relaxed byte dots have
implementation-dependent semantics. [WebAssembly specification](https://www.w3.org/TR/wasm-core-2/)

At 64 KiB on M4 Max, each cell gives the direct polyfill, handwritten
SWAR, and automatic SWAR in MiB/s of input.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Stereo difference | 2,503 / 16,470 / **16,086** | 2,663 / 19,378 / **20,398** | 1,764 / 11,580 / **12,074** |
| Scaled pixel gradient | 2,745 / 15,180 / **14,893** | 2,913 / 17,876 / **18,307** | 2,067 / 10,076 / **10,468** |

Automatic SWAR reached **5.1–7.7×** the direct polyfill and stayed
within 5.3% of handwritten SWAR. Plain SIMD reached 18,884–24,174
MiB/s. The build checks all 65,536 input byte pairs for both filters.
The M4 ran on AC power with background VM activity.
[Raw samples](signed-byte-results/arm64)

At 1 MiB on Ryzen, automatic SWAR reached 11,230–12,065 MiB/s
on V8, 10,673–11,795 on JavaScriptCore, and 8,167–9,111 on Wago.
It stayed within 5.2% of handwritten SWAR on both filters. Plain
SIMD reached 14,260–21,796 MiB/s across the three runtimes.
[Ryzen samples](signed-byte-results/x64)

```sh
npm run build:transform
arch=arm64
out=build/signed-byte-dots/results/$arch
sh corpora/dot/build-signed-byte.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signed byte dots' -- \
  env AS_SIMD_CONSTANT_DOT_SUITE=signed-byte-dots sh corpora/dot/measure-constant.sh \
    "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Use `arch=x64` on AMD64. Set `AS_SIMD_WORD_ARITHMETIC=1` to
select the packed profile in your application.

### Opposite weights with SIMD enabled

When neighboring coefficients have equal magnitudes and opposite signs,
as-simd replaces the two widened dot products with a single byte
pairwise add, a scale, and a correction. It proves that the scaled
difference fits in a signed halfword. Larger scales keep the original
saturating narrow.

At 1 MiB on M4 Max, rates are in MiB/s of input. The middle column
includes the rest of the optimizer with the difference rewrite disabled.
For the JavaScript engines the plain and automatic rates come from
separate pairs sharing that control.

| Filter and engine | Plain SIMD | Previous as-simd | Automatic | vs plain |
| --- | ---: | ---: | ---: | ---: |
| Stereo difference, V8 | 20,233 | 24,226 | **50,691** | 2.51× |
| Pixel gradient, V8 | 20,367 | 24,172 | **50,678** | 2.49× |
| Stereo difference, JavaScriptCore | 24,151 | 23,839 | **54,885** | 2.27× |
| Pixel gradient, JavaScriptCore | 24,363 | 24,224 | **57,348** | 2.35× |
| Stereo difference, Wago | 20,830 | 23,915 | **39,184** | 1.88× |
| Pixel gradient, Wago | 20,816 | 23,851 | **36,700** | 1.76× |

ARM64 V8, JavaScriptCore, and Wago select the rewrite automatically
at `-O3`. The default builds match the measured Wasm byte for byte.
Reproduce with `sh corpora/dot/build-signed-byte.sh "$arch" native-byte-differences`
and use `AS_SIMD_CONSTANT_DOT_SUITE=native-byte-differences` in the
measurement command above. Use `build/native-byte-differences/results/$arch`
for the results directory. Use `AS_SIMD_BYTE_DIFFERENCES=0` and
`AS_SIMD_CONSTANT_BYTE_PAIRS=0` to disable both native byte-pair
rewrites. The M4 ran on AC power with background VM activity.
[Raw samples for 64 KiB and 1 MiB](native-difference-results/arm64)

On Ryzen at 1 MiB, Wago reached **26,731 MiB/s** for stereo difference
and **25,335 MiB/s** for pixel gradient. That is 1.79× and 1.67× plain
SIMD and 20% and 11% above the preceding as-simd profile. AMD64 Wago
now selects the rewrite at `-O3`. The V8 gains versus the preceding
as-simd profile varied by case, and JavaScriptCore slowed by 26–27%.
The Ryzen receipts record background Zig and desktop activity.
[Ryzen samples](native-difference-results/x64)

### Constant-weight stereo sums and luma interpolation

The constant-weight matcher also handles coefficients held in local
variables. For equal-magnitude weights, it computes sums and differences
with one pairwise add and a lane mask. For unequal weights, it keeps
the products and result in 16-bit lanes when the proven output range
fits. Saturating inputs retain the original dot and narrow.

At 1 MiB on M4 Max, each cell gives plain SIMD, handwritten SIMD,
and automatic SIMD in MiB/s of input. The JavaScript comparisons
share an as-simd control in separate pairs.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Stereo sum | 19,992 / 57,792 / **56,528** | 39,306 / 56,735 / **63,017** | 20,170 / 26,191 / **36,817** |
| Alternating stereo sum and difference | 19,119 / 55,332 / **49,871** | 23,245 / 54,754 / **66,524** | 20,313 / 26,338 / **37,340** |
| 3:1 luma interpolation | 19,824 / 40,775 / **49,086** | 22,876 / 39,479 / **47,875** | 20,593 / 24,931 / **32,133** |

Automatic throughput was **1.56–2.83×** plain SIMD across those
1 MiB cases and exceeded the handwritten rates in seven of nine.
V8's two stereo filters were within 10% of the handwritten rates
at 1 MiB and faster than handwritten at 64 KiB. The M4 ran on AC
power with background VM activity. [Raw samples](constant-pair-results/arm64)

ARM64 V8, JavaScriptCore, and Wago use this rule at `-O3`.
Set `AS_SIMD_CONSTANT_BYTE_PAIRS=0` to isolate it. Build with
`sh corpora/dot/build-signed-byte.sh "$arch" constant-byte-pairs`
and use `AS_SIMD_CONSTANT_DOT_SUITE=constant-byte-pairs` and
`build/constant-byte-pairs/results/$arch` in the timing command
above. The verification runs all possible byte pairs through each
filter, including named weights and swapped dot operands.

On Ryzen at 1 MiB, V8 reached **33,292–36,709 MiB/s** and Wago reached
**25,628–29,599 MiB/s**. This is **1.81–1.94×** and **1.70–1.99×** plain
SIMD, respectively. The new profile improved V8 by 3–11% and Wago
by 16–42% over the preceding as-simd control. Both now select this
rule at `-O3` and reproduce the timed modules byte for byte.
JavaScriptCore keeps its existing schedule after the new one regressed
8–25% against its control. The Ryzen batch recorded background Zig
and desktop activity. [Ryzen samples](constant-pair-results/x64)

### Constant weights without Wasm SIMD

The packed arithmetic profile also fuses the same source with Wasm
SIMD disabled. Each GP word holds four results. The optimizer factors
out common shifts and uses the exact output bounds to handle signed
results down to −32,768. It keeps the saturating narrow when any input
can overflow. It only substitutes named weights when the constant
stays local and its uses are ordinary vector dots.

At 1 MiB on M4 Max, these are the automatic rates in MiB/s of input.

| Filter | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Stereo sum | 18,918 | 20,102 | 12,375 |
| Alternating stereo sum and difference | 17,010 | 20,486 | 11,207 |
| 3:1 luma interpolation | 19,855 | 22,645 | 12,262 |

The old packed profile ran at 1,771–2,947 MiB/s. The direct
polyfill ran at 65–99 MiB/s on these examples. It allocates values
for the intermediate vectors. The new packed results were within
7% of handwritten SWAR in all nine 1 MiB comparisons. The
ARM64 JavaScriptCore profile checks whether the scratch words can
be made private when a named-coefficient dot feeds a store. This
added **2.20–2.64×** in the JSC paired run. Programs that read the
scratch words across calls keep those writes. The build checks
those reads and compares writes before traps.
[Raw samples](word-constant-pair-results/arm64)

At 1 MiB on Ryzen, automatic SWAR reached 10,508–13,571 MiB/s on V8,
11,461–12,855 on JavaScriptCore, and 8,151–10,410 on Wago.
Plain SIMD ranged from 14,665 to 21,575 MiB/s across the three
runtimes. [Ryzen samples](word-constant-pair-results/x64)

Select the packed profile with `AS_SIMD_WORD_ARITHMETIC=1`.
Use `sh corpora/dot/build-signed-byte.sh "$arch" word-constant-byte-pairs`
to build this corpus. Set `AS_SIMD_CONSTANT_DOT_SUITE=word-constant-byte-pairs`
and write receipts under `build/word-constant-byte-pairs/results/$arch`
in the timing command above. Set `AS_SIMD_WORD_SCRATCH=1` to
isolate the JavaScriptCore scratch change.

## Constant signed halfword dot products without SIMD

The packed-arithmetic profile recognizes a repeated pair of signed
constant weights in an ordinary `i32x4.dot_i16x8_s`. It biases
each halfword so its product is nonnegative. Each result fits in a
32-bit slot, allowing two dot products in one GP word without carries
between slots. With equal weight magnitudes, the optimizer adds
the biased samples before doing one multiplication. It subtracts
the bias independently in each result lane and preserves the
fallback scratch words.

On ARM64, `AS_SIMD_WORD_ARITHMETIC=1` selects the rewrite for
SIMD-free speed builds. Set `AS_SIMD_WORD_HALFWORD_DOT=0` to isolate
it or `1` to test it on another target. At 1 MiB on M4 Max, rates for
the two stereo programs were:

| Engine and program | Plain SIMD | Previous SWAR | Handwritten SWAR | Optimized SWAR |
| --- | ---: | ---: | ---: | ---: |
| V8, mid | 54,193 | 7,943 | 12,428 | 14,302 |
| V8, side | 42,857 | 9,342 | 12,485 | 14,248 |
| JavaScriptCore, mid | 53,802 | 8,304 | 14,448 | 17,361 |
| JavaScriptCore, side | 53,945 | 9,185 | 14,597 | 17,333 |
| Wago, mid | 25,245 | 5,548 | 9,504 | 11,304 |
| Wago, side | 26,486 | 9,795 | 9,594 | 11,396 |

Rates are MiB/s of input. The color-weighted and minimum-coefficient
programs are also in the raw samples. All four programs passed
the scalar oracle over the full 16-bit input range, including signed
overflow, plus overlap, trap and scratch-word checks. [Raw samples](halfword-results/arm64).

```sh
npm run build:transform
arch=arm64
out=build/constant-halfword-dots/results
sh corpora/dot/build-halfword.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: constant halfword dots' -- \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

### Folding the rounding bias

For a constant add or subtract immediately after a halfword dot,
the transform folds the offset into the existing packed lane
correction. The correction wraps at 32 bits and still subtracts
the low bits under a guard. The high-bit adjustment stays local
to each lane. The rewrite matches a literal `i32x4.splat` on the
right of the dot, which cannot trap or observe the dot’s scratch
value before the final add.

The ARM64 packed-arithmetic profile enables both rewrites. Use
`AS_SIMD_WORD_HALFWORD_DOT_BIAS=0` to keep the halfword dot
optimization and isolate the separate add. Set
`AS_SIMD_HALFWORD_SUITE=bias` for the same build and timing
commands above, and use a separate output directory.

At 1 MiB on M4 Max, fusing the offset improved the four programs by
31–45% on V8, 57–86% on JavaScriptCore, and 29–34% on Wago over
packed dots with a separate add or subtract. Rates for stereo mid
rounding were:

| Runtime | Previous SWAR | Fused SWAR |
| --- | ---: | ---: |
| V8 | 9,229 | 13,338 |
| JavaScriptCore | 8,939 | 15,628 |
| Wago | 8,723 | 11,304 |

Rates are MiB/s of input. The final ARM64 packed-arithmetic
modules matched the measured automatic builds byte for byte.
The tests include overflow, trap, overlap, and live scratch
checks. [Raw samples](halfword-bias-results/arm64).

### Packing a range-proven shifted result

For a signed shift by 16, narrowing to i16 can take the selected
bits directly. For smaller shifts of a constant halfword dot,
the ARM64 packed-arithmetic profile bounds both signed products,
applies the bias, and checks whether the result fits before the
i32 shift and after it in i16. The transform still publishes the
high word of each original shift before evaluating the next input,
so a trap sees the same fallback scratch state.

At 1 MiB on M4 Max, these rates are MiB/s of input. Each arrow
compares the previous SWAR profile with the range-proven fusion.

| Runtime | PCM shift and pack | Rounded stereo mix |
| --- | ---: | ---: |
| V8 | 4,630 → 9,969 | 3,055 → 4,774 |
| JavaScriptCore | 5,295 → 11,728 | 3,437 → 5,244 |
| Wago | 2,654 → 8,009 | 2,118 → 4,283 |

The automatic shift-and-pack loop beat the handwritten SWAR
loop on V8 and JavaScriptCore and reached 99% of its Wago rate.
The rounded stereo loop reached 89–103% of handwritten SWAR.
Plain SIMD remained faster. The shipping modules matched the
measured automatic binaries, and the differential tests
included an audio dot whose range still requires saturation.
[Raw samples](shifted-narrow-results/arm64).

The separate branchless clamp experiment helped unsigned Wago
clipping by 68% at 1 MiB and lost 7–30% on the rounded stereo
mix across the three runtimes. General branchless narrowing
remains opt-in. [Branchless clamp samples](narrow-results/arm64).

Set `AS_SIMD_WORD_NARROW32=0` to disable these rewrites,
`shifts` for the range-proven path, or `1` for general branchless
narrowing. Reuse the halfword build and measure commands above
with `AS_SIMD_HALFWORD_SUITE=narrow-shifts` or `narrow` and a
separate results directory.

### Native shifted packing and signed stereo means

For shifts at least as wide as the destination lane, the native transform
can select the high bytes of each input with one shuffle. Any residual
shift runs once at the smaller width. The rewrite retains signed or
unsigned saturation when the source and destination ranges require it.
ARM64 V8 and JavaScriptCore select this pack. Wago keeps its previous
packing sequence.

The same transform recognizes a signed halfword pair sum scaled by a
power of two, optionally rounded, and shifted back to a signed halfword.
It proves that the two products and rounding bias fit in 32 bits before
replacing the computation. V8 and JavaScriptCore use two deinterleaves
and a signed mean built from the unsigned rounded average. Wago uses
signed pairwise sums and a shift. The rule can also use a literal
coefficient assigned once in the function prologue.

At 1 MiB on M4 Max, rates are MiB/s per input for rounded stereo mixing.
The JavaScript comparisons come from separate pairs. Wago combines
per-process median rates from opposite profile orders.

| Runtime | Stock SIMD | Handwritten SIMD | as-simd | vs stock |
| --- | ---: | ---: | ---: | ---: |
| V8 | 15,151 | 26,989 | 34,798 | 2.30× |
| JavaScriptCore | 20,397 | 29,886 | 36,436 | 1.79× |
| Wago | 14,502 | 7,012 | 20,833 | 1.44× |

Wago's handwritten column uses the same packed-average source as the
other runtimes. The Wago pairwise schedule also improves on the previous
as-simd rate of 17,500 MiB/s. At 64 KiB, the shifted pack ran 6–16% faster
than the prior transform on V8 and 21–26% faster on JavaScriptCore. The
1 MiB shifted-pack differences were small. The floor-mean code passed
the scalar oracle with a local coefficient. The archived floor timings
precede the local-coefficient matcher.

All measured builds matched a scalar oracle, including signed extrema,
mixed signedness, and exact rounding. The tests also check overlapping
spans and preserve the original trap behavior. The shipping rounded-mean
function bodies match the measured Wasm. The full 24-program application
modules rebuilt byte-for-byte with the rules enabled and disabled.
The host ran on AC power with background virtualization and indexing.
[Raw samples, module hashes, and host snapshots](narrow-native-arm64.tar.gz).

```sh
npm run build:transform
sh corpora/dot/narrow-native.sh build arm64
sh corpora/json-as/digit-runs/build-wago.sh build/shifted-narrow-native/wago-runner
python3 ~/benchmark-lock.py --wait --owner 'as-simd: native narrowing' -- \
  sh corpora/dot/narrow-native.sh measure arm64
```

Set `AS_SIMD_SHIFTED_NARROW=0` or `AS_SIMD_STEREO_AVERAGE=0` to isolate
the respective rules. The measurement script builds explicit schedules
with local-coefficient matching disabled to reproduce the archive.

### Scratch proof across no-op instructions

The packed byte-dot module includes an empty fallback function after
optimization. Binaryen's JavaScript expression-info decoder throws for
its no-op body. The scratch proof now handles that instruction before
calling the decoder. This allows the existing proof to remove
18 scratch accesses from the five-filter module. Reads that might
observe a previous invocation's scratch value still keep the global.

The focused build compiles plain SIMD, tuned SIMD, direct fallback,
handwritten SWAR, and the packed transform. The timing pairs compare the
fixed transform with the previous automatic build and handwritten SWAR.
`AS_SIMD_WORD_SCRATCH=expose` reproduces the previous automatic Wasm
byte for byte for these five filters. The build checks exact outputs,
overlaps, stores preceding traps, and scratch values visible across calls.

```sh
npm run build:transform
root=build/constant-byte-dot-scratch
sh corpora/dot/inline-scratch.sh build
sh corpora/json-as/digit-runs/build-wago.sh "$root/inline-wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed byte-dot scratch proof' -- \
  sh corpora/dot/inline-scratch.sh measure build/twitter.min.json "$root/inline-wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  build/twitter.min.json "$root/inline-scratch-results"
```

At 1 MiB on M4 Max, the unsigned pixel filter reached the following
rates in input MiB/s. The last column is the geometric-mean speedup
across all five filters at that size.

| Runtime | Previous automatic | Fixed automatic | Pixel filter speedup | Five-filter speedup |
| --- | ---: | ---: | ---: | ---: |
| V8 | 19,930 | 22,590 | 1.13× | 1.12× |
| JavaScriptCore | 9,246 | 24,553 | 2.66× | 1.66× |
| Wago | 13,204 | 14,218 | 1.08× | 1.04× |

The JavaScriptCore pixel filter reached 0.96× handwritten SWAR in its
direct pair. The four-tap accumulator was about 5% slower than the
previous automatic build on both JavaScript engines at 64 KiB.
The M4 ran on AC power with background virtualization and indexing.
[Rates for all filters and both sizes](inline-scratch-results/arm64.jsonl),
[raw samples and module hashes](inline-scratch-results/arm64.tar.gz).

Extract the archive and pass its `inline-scratch-results` directory
to the report command to verify the results against fresh builds.

## Four-byte dots with base SIMD

When the Wasm target has SIMD but lacks Relaxed SIMD, the transform can
still compile the ordinary `i32x4.relaxed_dot_i8x16_i7x16_add_s` call.
The fallback uses signed byte products and a wrapping 32-bit accumulator,
including inputs with bit 7 set. A pair of `-128 × -128` products has
sum 32,768, so the four-byte fallback keeps that sum in a 32-bit lane.

The [stream kernel](relaxed-fallback.ts) adds four signed byte products
to each accumulator lane. It compares the automatic lowering with three
handwritten base-SIMD schedules. One widens the products before pairwise
addition. The AMD64 V8 schedule splits the even and odd byte lanes with
packed shifts, then issues two halfword dot products. AMD64 Wago uses the
same schedule. JavaScriptCore
widens the low and high byte halves and issues the two halfword dots
on those halves. The [JavaScript driver](measure-relaxed-fallback.mjs) and
[Wago driver](measure-relaxed-fallback.go) check a separate signed scalar
oracle and rotate the run order before recording throughput.

Median MiB/s on Ryzen 5950X, pinned to logical CPU 2.

| Runtime | 64 KiB, previous → selected | 1 MiB, previous → selected |
| --- | ---: | ---: |
| V8 | 13,475 → 18,847 (1.40×) | 13,482 → 19,187 (1.42×) |
| JavaScriptCore | 7,295 → 11,961 (1.64×) | 7,210 → 11,713 (1.62×) |
| Wago | 7,206 → 12,043 (1.67×) | 6,906 → 11,898 (1.72×) |

The automatic V8 and JavaScriptCore exports share their selected handwritten
function bodies. Wago was measured with the three handwritten controls
before enabling the fastest one. Its tuned export also shares the measured
parity body. [Samples and module hashes](relaxed-fallback-ryzen.json).

```sh
atock -t build -d 'as-simd: base SIMD byte-dot controls' -- sh -ec '
  npm run build:transform
  out=build/relaxed-dot
  mkdir -p "$out"
  for engine in v8 jsc wago; do
    AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_BASE_BYTE_DOTS=0 node_modules/.bin/asc \
      corpora/dot/relaxed-fallback.ts --config none --runtime stub -O3 \
      --initialMemory 112 --enable simd --transform ./transform -o "$out/$engine.wasm"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out" corpora/dot/measure-relaxed-fallback.go
'
atock -t bench -d 'as-simd: compare base SIMD byte-dot schedules' -e 1m -- taskset -c 2 sh -ec '
  node --no-liftoff corpora/dot/measure-relaxed-fallback.mjs build/relaxed-dot/v8.wasm
  bun corpora/dot/measure-relaxed-fallback.mjs build/relaxed-dot/jsc.wasm
  build/relaxed-dot/wago build/relaxed-dot/wago.wasm
'
```

The commands assume a Ryzen host with both JavaScript runners on `PATH`.
Each sample reports MiB/s of the byte stream, using 32 MiB of input per
sample. The two input streams and the accumulator are loaded each pass.

## Recognizing ordinary SIMD dots

The [four stream programs](base-streams.ts) implement signed, unsigned,
and mixed-sign four-byte accumulators using ordinary AssemblyScript SIMD.
They use either widened products followed by pairwise sums or two
explicit halfword dots. The transform finds the two complementary
shuffles that add adjacent pairs into a 32-bit lane. It checks the
signedness of the multiply and widening, and uses the reaching vector
locals to verify that both halves read the same inputs. If a half result
remains live, the parity rewrite keeps the existing schedule.

AMD64 V8 and Wago split the even and odd lanes and use two halfword
dots. JavaScriptCore uses the halfword dots with the original low/high
layout. The benchmark includes a stock AssemblyScript build, as-simd with
only this pass off, and the experimental build that also rewrites
mixed-sign dots on V8 and JavaScriptCore. That mixed-sign rewrite was
slower than the existing V8 preset and neutral on JavaScriptCore at both
tested sizes. The Wago profile enables it.

The table shows medians combined across opposite process orders for
1 MiB inputs on Ryzen 5950X. Throughput is MiB/s of one input stream.

| Runtime | Kernel | Stock SIMD | With as-simd | vs. stock | vs. as-simd with this pass off |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Signed | 12,744 | 15,891 | 1.25× | 1.31× |
| V8 | Unsigned | 11,630 | 13,712 | 1.18× | 1.20× |
| V8 | Explicit halfword dots | 12,405 | 16,798 | 1.35× | 1.36× |
| JavaScriptCore | Signed | 7,228 | 11,521 | 1.59× | 1.57× |
| JavaScriptCore | Unsigned | 9,501 | 11,751 | 1.24× | 1.22× |
| Wago | Signed | 5,880 | 9,245 | 1.57× | 1.55× |
| Wago | Unsigned | 4,880 | 9,254 | 1.90× | 1.89× |
| Wago | Mixed-sign | 6,099 | 9,114 | 1.49× | 1.36× |
| Wago | Explicit halfword dots | 7,010 | 9,195 | 1.31× | 1.37× |

The last column uses a separate matched control on V8 and JavaScriptCore.
Wago measures all three builds in each process. The [capture](base-streams-ryzen.tar.gz)
includes both 64 KiB and 1 MiB inputs, the input hash, module hashes, and
per-round times. The correctness suite also covers unaligned inputs,
forward and backward overlap, and writes before a memory trap.

```sh
atock -t build -d 'as-simd: ordinary byte-dot streams' -- sh -ec '
  npm run build:transform
  AS_SIMD_BASE_DOT_EXPERIMENT=1 sh corpora/dot/base-streams.sh build
  sh corpora/json-as/digit-runs/build-wago.sh build/base-dot-streams/runner corpora/stream-order/wago.go
'
atock -t bench -d 'as-simd: ordinary byte-dot streams' -e 3m -- taskset -c 2 \
  sh corpora/dot/base-streams.sh measure build/base-dot-streams/results build/base-dot-streams/runner/wago
```

Omit `AS_SIMD_BASE_DOT_EXPERIMENT=1` to build the shipping profiles. Set
`AS_SIMD_BASE_BYTE_DOTS=0` when building an application to isolate the
pass.

## Allocation-free dots with SIMD disabled

The same four [ordinary AssemblyScript streams](base-streams.ts) now
lower to integer loads, dot arithmetic, and stores when built without
SIMD. The transform follows the widening, pairwise reduction, and
shuffle across private helpers, including compile-time signedness
branches. It can remove temporary vectors when their intermediate
values stay inside the accumulator. It keeps the original code for
live intermediate values and addresses with observable effects.

The experiment compared four independent scalar multiplies with two
packed schedules. Both packed schedules use two 64-bit multiplies
per group of four products. One collects the diagonal products. The
other reverses byte pairs to accumulate the dot in the middle field.
Scalar multiplication won for signed and mixed-sign input across both
hosts and three runtimes. The default also uses scalar multiplication
for unsigned input, with the packed diagonal schedule selected for
x64 JavaScriptCore.

Unsigned stream throughput at 64 KiB, in MiB/s of one input stream.

| Host | Runtime | Stock SIMD | Direct polyfill | Optimized SIMD-free |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 26,594 | 48 | 4,805 |
| M4 Max | JavaScriptCore | 25,066 | 58 | 5,205 |
| M4 Max | Wago | 7,133 | 39 | 3,652 |
| Ryzen 5950X | V8 | 11,410 | 17 | 1,786 |
| Ryzen 5950X | JavaScriptCore | 9,488 | 19 | 1,746 |
| Ryzen 5950X | Wago | 4,874 | 13 | 1,432 |

Each result combines medians from opposite process orders. JavaScript
controls ran in separate comparison pairs with a shared packed
variant. Wago measured all variants in each process. The
[capture](word-streams-m4-ryzen.tar.gz) includes raw 64 KiB and 1 MiB
samples, code and input hashes, and the selected profiles. The default
Wasm bodies for all four kernels match the measured bodies across
all six host/runtime combinations.

Build on the host where you will run the benchmark, using `arm64`
for M4 and `x64` for Ryzen.

```sh
arch=arm64
atock -t build -d 'as-simd: SIMD-free byte-dot profiles' -- sh -ec '
  npm run build:transform
  sh corpora/dot/word-streams.sh build "$1"
  sh corpora/json-as/digit-runs/build-wago.sh build/word-dot-streams/runner corpora/stream-order/wago.go
' sh "$arch"
atock -t bench -d 'as-simd: SIMD-free byte-dot profiles' -e 3m -- \
  sh corpora/dot/word-streams.sh measure build/word-dot-streams/results build/word-dot-streams/runner/wago
```

The Ryzen capture pinned the benchmark to logical CPU 2. Set
`AS_SIMD_WORD_DOT_STREAMS=0` to disable the fold in an application.
`scalar`, `packed`, and `center` select the individual schedules.
