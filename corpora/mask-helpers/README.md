# Packed words across SIMD mask helpers

The AssemblyScript fixture tests ordinary SIMD helper calls in three
buffer loops. It sums structural byte masks over JSON text, counts blocks
with high UTF-8 bits, and counts groups of eight PCM16 samples that fall
within a quiet range. The handwritten build uses two 64-bit words per block.

The SIMD-free compiler uses this rule at `-O3`. Set
`AS_SIMD_WORD_MASK_HELPERS=0` to compare the previous fallback. It handles
same-source private helpers that take vector arguments and return a lane
mask, `any_true`, or `all_true`. The helper's straight-line vector operations
are lowered with the call's arguments so an eligible local can stay in two
integer words across the call. The correctness check exercises unaligned
loads, both ends of the PCM range, partial memory spans, and mask and
boolean returns.

## M4 Max

Each cell gives **previous fallback / automatic fallback / handwritten SWAR /
plain SIMD** in MiB/s. The JavaScript rates for the automatic fallback come
from the corresponding comparison with the previous fallback. The runs used
AC power and 64 KiB buffers, alternating module order.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| JSON structural masks | 49 / 5,206 / 7,812 / 14,676 | 59 / 6,147 / 8,953 / 16,913 | 42 / 3,426 / 5,259 / 13,524 |
| UTF-8 high-bit blocks | 552 / 28,964 / 35,996 / 39,378 | 670 / 33,555 / 35,244 / 41,203 | 453 / 18,066 / 29,011 / 23,422 |
| Quiet PCM16 blocks | 89 / 8,250 / 22,927 / 33,036 | 108 / 9,135 / 23,678 / 35,422 | 75 / 6,085 / 14,118 / 22,588 |

[Raw samples](results/arm64).

## Ryzen 7 7800X3D

Each cell gives the paired previous fallback → automatic fallback in MiB/s.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| JSON structural masks | 41 → 2,913 | 45 → 3,067 | 33 → 2,787 |
| UTF-8 high-bit blocks | 455 → 23,069 | 502 → 25,432 | 356 → 16,965 |
| Quiet PCM16 blocks | 75 → 4,304 | 82 → 4,869 | 60 → 3,925 |

The JavaScriptCore high-bit scan reached 25,487 MiB/s in its separate paired
comparison with plain SIMD at 25,475 MiB/s. [Raw samples](results/x64).

## Bounded PCM16 levels

The quiet PCM kernel accepts eight signed samples in the interval
−512 through 511. For SIMD-free builds at `-O3`, the transform combines the
two comparisons into a guarded word addition and an outside-range mask.
The transform matches intervals whose size is a power of two. It preserves
the saved lane comparison and combined predicate that explicit SWAR callers
can read. Set `AS_SIMD_WORD_RANGES=0` to use the separate comparisons.

`AS_SIMD_VECTOR_RANGES=1` combines two signed SIMD bounds using one wrapping
bias and one comparison, including cases where the first comparison saves
a loaded vector in a local. The x64 profile selects it at `-O3`. Set
`AS_SIMD_VECTOR_RANGES=0` to use the separate comparisons. The experimental PCM schedules use the same
range in four consecutive blocks. They vary the number of blocks handled
by integer words from zero to four. The fixture checks short tails, unaligned
input, and traps. The scratch checker compares signed byte, halfword, and
word ranges against scalar decisions.

On M4 Max, the two compiler rules improved PCM16 throughput on all three
runtimes. Each cell gives the paired control → candidate in MiB/s.

| Rewrite | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| SIMD range fusion | 41,733 → 42,934 | 42,623 → 43,139 | 25,790 → 27,886 |
| Packed word range fusion | 7,921 → 15,738 | 8,422 → 16,898 | 6,066 → 11,304 |

In the handwritten runs, the all-SIMD schedule led each runtime. It reached
39,171 MiB/s on V8, 47,024 on JavaScriptCore, and 27,365 on Wago. Sending one
of every four blocks through GP words reached 38,020, 45,284, and 23,750
MiB/s respectively. The compiler profiles keep the existing instruction
mix for this kernel. [SIMD range samples](results/arm64-simd-ranges),
[packed range samples](results/arm64-ranges), [mix samples](results/arm64-pcm-mix).

| Ryzen PCM16, MiB/s | Plain SIMD | Transform with separate comparisons | SIMD range fusion |
| --- | ---: | ---: | ---: |
| V8 | 15,758 | 20,445 | 26,641 |
| JavaScriptCore | 20,126 | 21,631 | 25,275 |
| Wago | 13,743 | 13,694 | 17,485 |

The JavaScript columns come from two paired comparisons with the fused build.
The packed range rule also improved the fallback from 4,334 to 8,703 MiB/s
on V8, from 4,960 to 9,965 on JavaScriptCore, and from 3,934 to 7,386 on Wago.
[Ryzen SIMD range samples](results/x64-simd-ranges),
[Ryzen packed range samples](results/x64-ranges).

`AS_SIMD_WORD_SCRATCH=private` inlines the packed-word helpers and localizes
fallback scratch slots whose reads all have a preceding write in the same
straight-line region. The paired control uses the same inlining and cleanup
without privatizing the slots.

| M4 Max PCM16, MiB/s | Paired control | Private scratch | Handwritten SWAR |
| --- | ---: | ---: | ---: |
| V8 | 15,513 | 19,074 | 22,607 |
| JavaScriptCore | 17,148 | 27,140 | 23,265 |
| Wago | 11,162 | 15,401 | 14,097 |

The V8 and JavaScriptCore handwritten rates come from separate paired runs.
The alternate compiler mode preserves scratch reads across calls and
branches when analysis finds those reads. [Scratch samples](results/arm64-scratch).

## Outside a lane window

Two comparisons on the same SIMD value can reject values below or
above an interval. The transform biases the interval to the start
of the signed lane range and tests its complement with one SIMD
comparison. The SIMD-free lowering applies the same rule to
`all_true`, bitmasks, and mask popcounts. It keeps both the final
lane comparison and the combined predicate visible to callers
that read the fallback high words.

The [AssemblyScript fixture](outside-ranges.ts) counts clips in
signed PCM, rejected unsigned sensor samples, and blocks beyond
fixed-point depth bounds. The tests cover strict and inclusive
bounds, reversed operands, overlapping intervals, and the
fallback high words.
The builder includes stock SIMD, handwritten SIMD, and enabled
and disabled optimizer controls in native and SIMD-free builds.

At 1 MiB on M4 Max, the native profile with range fusion enabled
measured the following input rates. The ratios compare with stock SIMD.

| Runtime | PCM clips | Sensor samples | Depth blocks |
| --- | ---: | ---: | ---: |
| V8 | 43,786 MiB/s (1.30×) | 26,823 MiB/s (1.34×) | 44,168 MiB/s (1.66×) |
| JavaScriptCore | 42,838 MiB/s (1.17×) | 21,729 MiB/s (1.09×) | 42,925 MiB/s (1.46×) |
| Wago | 31,403 MiB/s (1.28×) | 20,277 MiB/s (1.25×) | 31,762 MiB/s (1.26×) |

Across both sizes and placements, the native rule improved 1–11%
over the otherwise identical profile with range fusion disabled.
The first SIMD-free capture still allocated a vector at each helper
call. That limited throughput to 0.02–0.03× stock SIMD.
[M4 samples and module hashes](results/outside-ranges/arm64).

On Ryzen 9 5950X at 1 MiB with aligned input, the native profile
measured these input rates against stock SIMD.

| Runtime | PCM clips | Sensor samples | Depth blocks |
| --- | ---: | ---: | ---: |
| V8 | 23,523 MiB/s (1.46×) | 27,616 MiB/s (1.67×) | 23,616 MiB/s (1.55×) |
| JavaScriptCore | 22,328 MiB/s (1.10×) | 29,667 MiB/s (1.29×) | 22,208 MiB/s (1.16×) |
| Wago | 14,103 MiB/s (1.18×) | 17,353 MiB/s (1.37×) | 14,568 MiB/s (1.47×) |

The Ryzen JavaScriptCore 64 KiB PCM case was sensitive to module order.
Two captures of the same aligned native binaries gave 1.06× and
0.80× against the rule-disabled control.
[Ryzen samples and module hashes](results/outside-ranges/x64).

Resolving the compile-time branch in each scalar helper removed all
4,096 vector allocations per 64 KiB on all three SIMD-free kernels.
After that change, range fusion reached 1.72–2.98× on M4 and
1.73–3.30× on Ryzen against the allocation-free control with only the
range fusion disabled. Optimized SWAR reached 0.42–0.85× stock SIMD
across the two hosts. Ryzen Wago's aligned 1 MiB sensor rate went from
159 to 6,793 MiB/s in the two captures.
[M4 allocation-free capture](results/outside-ranges/unboxed-arm64) ·
[Ryzen allocation-free capture](results/outside-ranges/unboxed-x64).

```sh
arch=arm64
atock -t test -- sh corpora/mask-helpers/outside-ranges.sh build "$arch"
atock -t bench -d 'as-simd: complement of paired lane bounds' -e 4m -- \
  sh corpora/mask-helpers/outside-ranges.sh measure "$arch"
for phase in 0 1; do
  node corpora/mask-helpers/report-outside-ranges.mjs "build/outside-ranges/$arch" "$phase"
done
```

Use `arch=x64` on AMD64. Both module orders measure 64 KiB and
1 MiB input spans, aligned to 64 bytes and offset by one byte. The
runner treats the same pinned Twitter bytes as input to each kernel.

## Unsigned lane windows

At `-O3`, all x64 profiles and the ARM64 Wago profile fuse eligible unsigned
halfword and word comparisons in SIMD. The x64 and ARM64 SIMD-free profiles also
fuse packed byte ranges. `AS_SIMD_UNSIGNED_RANGES=1` enables native byte
fusion as well, and `0` disables unsigned fusion. The SIMD path biases the interval into a
single signed comparison. The SWAR path handles inclusive ranges with a
power-of-two length and preserves the saved high word of both the last
comparison and the combined mask. `AS_SIMD_VECTOR_RANGES=0` and
`AS_SIMD_WORD_RANGES=0` disable the corresponding range passes.

The corpus counts complete blocks in luminance, sample and 32-bit word
windows. The input includes fully accepted blocks and single-lane misses.
It compares plain SIMD, a handwritten biased comparison, transformed SIMD
with and without unsigned fusion, and the two SIMD-free lowering variants.

### M4 Max native SIMD results

MiB/s at 64 KiB. Each cell gives the matched transform control followed by
unsigned fusion. The JavaScript processes used Node 26.4.0 and Bun 1.4.0.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Luminance window | 40,837 → 41,241 | 41,166 → 41,601 | 26,501 → 26,574 |
| Sample window | 40,124 → 41,375 | 41,118 → 41,575 | 24,045 → 26,438 |
| Word window | 40,875 → 41,239 | 40,811 → 41,405 | 23,974 → 25,917 |

The optimized Wago sample and word windows also beat the handwritten
comparisons at 21,981 and 21,954 MiB/s. The JavaScript gains against the
matched controls were 1–3%. [Raw samples](results/arm64-unsigned-simd).

### M4 Max SIMD-free results

The same 64 KiB input through the SIMD polyfill, measured in MiB/s.
Each cell gives the matched fallback control followed by unsigned fusion.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Luminance window | 480 → 553 | 607 → 644 | 406 → 460 |
| Sample window | 499 → 556 | 630 → 648 | 407 → 461 |
| Word window | 498 → 556 | 620 → 647 | 407 → 454 |

[Raw samples](results/arm64-unsigned-words).

### Ryzen 7 7800X3D results

At 64 KiB, native halfword fusion changed 20,423 to 26,300 MiB/s on V8,
21,914 to 25,849 on JavaScriptCore, and 16,158 to 17,887 on Wago.
The native word window gained 30%, 18%, and 11%, respectively. The native
byte window fell 5% on JavaScriptCore. SIMD-free builds gained 4–7%
over their matched fallback controls across the nine engine and kernel
combinations. [Native samples](results/x64-unsigned-simd),
[fallback samples](results/x64-unsigned-words).

```sh
for engine in v8 jsc wago; do
  node corpora/mask-helpers/build-unsigned.mjs "$arch" "$engine"
done
input=build/unsigned-ranges/windows.bin
for sweep in unsigned-simd unsigned-words; do
  out="build/unsigned-ranges/$arch-$sweep"
  MASK_HELPERS_SWEEP="$sweep" python3 ~/benchmark-lock.py --wait --owner "as-simd: $sweep" -- \
    sh corpora/mask-helpers/measure.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER"
  MASK_HELPERS_SWEEP="$sweep" node corpora/mask-helpers/report.mjs "$arch" "$input" "$out"
done
```

## Arbitrary intervals on the SIMD-free fallback

The ARM64 and x64 speed profiles fuse `all_true(and(lower, upper))` in
SIMD-free builds, including arbitrary lengths, strict comparisons, and
literal-first operands. The fused code biases each lane to zero and uses a
guard-bit addition to check the upper limit. It preserves the comparison and
conjunction scratch words. Set `AS_SIMD_GENERAL_WORD_RANGES=0` to use the
previous limited range matcher.

At 64 KiB on M4 Max, the fused fallback gained 1.84–1.95× on V8, 1.52–1.76×
on JavaScriptCore, and 1.90–2.00× on Wago against the matched unfused
fallback. Native SIMD reached higher throughput for all three kernels on
all three engines. [Raw samples and MiB/s by kernel](results/arm64-general-words).

On Ryzen at the same size, the corresponding gains were 2.05–2.16× on V8,
1.81–1.97× on JavaScriptCore, and 1.79–1.86× on Wago. The three Wago
kernels went from 4,345–4,514 MiB/s to 8,069–8,091 MiB/s. [Ryzen
samples and per-kernel rates](results/x64-general-words).

Both speed profiles also fuse `bitmask(and(lower, upper))` into packed lane
flags. Counting and filtering code can consume a scalar mask while preserving
the two scratch words. At 64 KiB on M4 Max, three lane-count kernels gained
1.11–1.28× on V8, 1.13–1.31× on JavaScriptCore, and 1.24–1.56× on Wago
against the matched fallback. Wago's byte range count went from
6,130 to 9,551 MiB/s. [Raw samples and per-kernel rates](results/arm64-general-range-masks).
Ryzen gained 1.15–1.48× on V8, 1.17–1.37× on JavaScriptCore, and
1.20–1.42× on Wago. [Ryzen samples](results/x64-general-range-masks).

```sh
for engine in v8 jsc wago; do
  node corpora/mask-helpers/build-unsigned.mjs "$arch" "$engine" general
done
export AS_SIMD_RANGE_MODULES=build/general-ranges
export MASK_HELPERS_SWEEP=unsigned-words
input="$AS_SIMD_RANGE_MODULES/windows.bin"
out="$AS_SIMD_RANGE_MODULES/results-$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: arbitrary packed intervals' -- \
  sh corpora/mask-helpers/measure.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER"
node corpora/mask-helpers/report.mjs "$arch" "$input" "$out"
```

Pass `general-mask` instead of `general` to the build script and use
`AS_SIMD_RANGE_MODULES=build/general-range-masks` for the mask sweep.

When a count immediately consumes an interval bitmask, the ARM64 and x64
SIMD-free speed profiles count packed flags directly. A one-bit shift
separates the flags from the two words so one popcount can cover the
whole vector. Both fallback scratch words are still published.

At 64 KiB on M4 Max, this gained 1.42–1.91× on V8, 1.15–1.78× on
JavaScriptCore, and 1.22–1.81× on Wago over the optimized bitmask followed
by a scalar popcount. Wago's halfword range count reached 11,373 MiB/s
from 6,283. [Raw samples and rates](results/arm64-general-range-counts).
Ryzen gained 1.46–2.26× on V8, 1.43–2.45× on JavaScriptCore, and
1.34–1.90× on Wago. The JavaScriptCore halfword count reached
10,292 MiB/s from 4,200. [Ryzen samples and rates](results/x64-general-range-counts).

Use the `general-count` build mode and
`AS_SIMD_RANGE_MODULES=build/general-range-counts` to reproduce the
comparison. Set `AS_SIMD_RANGE_POPCOUNT=0` to disable the rewrite or
`1` to request it on another target.

## Reproduce

Use AssemblyScript 0.28.20 and the Twitter fixture from json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Set `arch` to `arm64` or `x64`
and use the [Wago runner](../stream-order#reproduce) built against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
mkdir -p build
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
node corpora/mask-helpers/build.mjs "$arch"
node corpora/mask-helpers/check.mjs "build/mask-helpers/$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: SIMD mask helpers' -- sh corpora/mask-helpers/measure.sh "$arch" build/twitter.min.json build/mask-helpers/results "$WAGO_STREAM_RUNNER"
node corpora/mask-helpers/report.mjs "$arch" build/twitter.min.json build/mask-helpers/results
```

Run `node corpora/mask-helpers/range-scratch.mjs` to check range semantics and
the saved scratch words. Set `MASK_HELPERS_SWEEP` to `ranges`, `simd-ranges`,
`pcm-mix`, or `scratch` for the corresponding PCM sweep. Use a separate receipt
directory for each sweep and pass the same setting to the reporter.
