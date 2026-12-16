# Frame blending and PCM mixing

## Thresholded blends and mixes

`sum-thresholds.ts` generates packed foreground and residual masks from
paired image buffers and counts active PCM lanes after a saturating mix.
It uses the ordinary AssemblyScript SIMD API. The SIMD-free optimizer
can compare the full sum before rounding or clipping, keeping just one
bit per lane. It uses a packed comparison at the carry boundary and
widened alternating lanes for other thresholds. The handwritten
profile calls the packed helper directly.

The build checks all 65,536 byte pairs, 65,536 halfword pairs that include
both sides of the thresholds, and overlapping buffers and partial writes
before an out-of-bounds trap. The measurement pairs each automatic build
with stock SIMD, the unoptimized polyfill, the preceding SWAR optimizer,
and handwritten SWAR. It counts bytes in one input span.

```sh
arch=arm64                    # x64 on Ryzen
out="build/sum-thresholds/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- npm run build:transform
atock -t build -- sh corpora/frame-blend/sum-thresholds.sh "$arch" "$out"
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: thresholded blends and mixes' -e 2m -- \
  env AS_SIMD_PAIRED_BASELINES='plain polyfill control hand' \
  sh corpora/measure-paired-streams.sh "$out" sum-thresholds "$revision" auto
node corpora/frame-blend/report-sum-thresholds.mjs "$out"
```

`AS_SIMD_WORD_SUM_THRESHOLDS=1` enables the experimental lowering in
SIMD-free speed builds. The reproduction script sets it for the
automatic profile.

At 1 MiB per input span, the geometric mean across all eight kernels
was 1.33–1.43× the previous SWAR optimizer. The *PCM mix activity*
column uses MiB/s and a speedup from the same paired SWAR comparison.
The other speedup columns are eight-kernel geometric means.

| Host | Engine | PCM mix activity | vs. prior SWAR | vs. handwritten SWAR | vs. stock SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 9,328 MiB/s (2.14×) | 1.37× | 0.97× | 0.35× |
| M4 Max | JavaScriptCore | 10,171 MiB/s (2.16×) | 1.41× | 0.96× | 0.43× |
| M4 Max | Wago | 7,896 MiB/s (2.26×) | 1.43× | 0.97× | 0.48× |
| Ryzen 5950X | V8 | 4,475 MiB/s (2.37×) | 1.36× | 0.89× | 0.20× |
| Ryzen 5950X | JavaScriptCore | 3,905 MiB/s (1.99×) | 1.33× | 0.93× | 0.18× |
| Ryzen 5950X | Wago | 3,063 MiB/s (2.24×) | 1.41× | 0.88× | 0.28× |

The M4 capture uses `bc8ee63e`, which applies the existing whole-module
scratch proof. Its generated SWAR kernels have zero accesses to the scratch
globals. The Ryzen capture uses `e40c4561`, before scratch localization.
For each target, the scratch edit preserved all four baseline module hashes.
The negative signed residual is a control for the earlier sign-preserving
subtraction rule. That rule consumed the predicate before the new
arithmetic fusion could match it.
[M4 samples and manifest](results/sum-thresholds/arm64.tar.gz),
[Ryzen samples and manifest](results/sum-thresholds/x64.tar.gz).

## Native paired sign masks

`paired-signs.ts` emits compact masks for depth flooring, PCM gates,
and signed residuals. Two adjacent 16-bit lane masks fit in one byte-lane
bitmask, and two adjacent 32-bit lane masks fit in one halfword-lane
bitmask. The transform keeps the original input order, including trapping
loads, and reduces the pair with one signed narrow or shuffle.

When two halfword comparisons have the same threshold safely inside the
range of a signed byte, the vector schedules can narrow the inputs first and
compare them together. A signed comparison against zero or minus one can
also collapse to a direct bitmask of the input signs. The mixed schedule
uses a SIMD shuffle followed by GP lane extraction and a multiply to
gather the packed bits. The handwritten baseline uses signed narrowing.

```sh
arch=arm64                    # x64 on Ryzen
out="build/paired-signs/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
atock -t build -- npm run build:transform
atock -t build -- sh corpora/frame-blend/paired-signs.sh "$arch" "$out"
node corpora/frame-blend/stable-input.mjs "$out/input.bin" 1048576 2 dense
atock -t bench -d 'as-simd: native paired sign masks' -e 90s -- \
  sh corpora/measure-paired-streams.sh "$out" paired-signs "$revision" narrow shuffle mixed
node corpora/frame-blend/report-paired-signs.mjs "$out"
```

`AS_SIMD_PACK_SIGN_MASKS` selects `narrow`, `shuffle`, or `mixed`.
`AS_SIMD_SIGNED_SIGN_MASKS=1` enables sign folding for standalone
bitmask consumers, including the odd tail in this corpus.

Speed builds use these schedules automatically for the named targets.
Set `AS_SIMD_PACK_SIGN_MASKS=0` to disable pairing or
`AS_SIMD_SIGNED_SIGN_MASKS=0` to disable the standalone sign fold.

| Target | Engine | 16-bit lanes | 32-bit lanes |
| --- | --- | --- | --- |
| ARM64 | V8 | Shuffle | Shuffle |
| ARM64 | JavaScriptCore | Shuffle | Mixed |
| ARM64 | Wago | Narrow | Mixed |
| x64 | V8, JavaScriptCore | Narrow | Narrow |
| x64 | Wago | Narrow | Original code |

The default exports matched the corresponding measured schedules on all
six profiles. The separate 24-program deployment cohort remained
byte-identical on both targets, with and without SIMD.

The strongest mixed case was the M4 32-bit residual bitmap.
At 1 MiB per input span, JavaScriptCore reached **50,686 MiB/s**,
**1.86× stock SIMD** and **1.52× handwritten SIMD** in separately
paired comparisons. Wago reached **26,263 MiB/s**, **1.37× stock**
and **1.15× handwritten**. V8's vector shuffle reached
**43,107 MiB/s** for the same kernel, **1.82× stock**.

On Ryzen, narrowing led across the JavaScriptCore tests, with a
four-kernel geometric mean of **1.55× stock SIMD**. V8's narrow and
shuffle schedules reached **1.77×** and **1.88×** stock. The Wago
narrow schedule improved the three halfword kernels **1.47–1.63×**
while its word residual reached **0.72×** at 1 MiB. The mixed schedule
reached **0.75–0.79×** stock on Ryzen in the four-kernel geometric
mean across the three engines.

The captures used `95b72ff2` and AssemblyScript 0.28.20, with nine
samples in each module order at 64 KiB and 1 MiB. Rates count bytes
in one input span.
[M4 samples and manifest](results/paired-signs/arm64.tar.gz),
[Ryzen samples and manifest](results/paired-signs/x64.tar.gz).

## Signed rounded midpoints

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

## SIMD-free midpoints

The SIMD-free transform recognizes widening, addition, a one-bit shift,
and narrowing before it lowers vector locals. It uses a packed unsigned
average with a sign-bit bias for signed lanes. An additional complement
reverses the rounding direction for the floor form. The fold requires
matching operands and rounding in both halves, and retains widened
intermediates when another expression still uses them.

The ARM64 speed profiles select the fold on V8, JavaScriptCore, and
Wago. They also apply the existing scratch-localization pass when the
module can keep its temporary upper halves private. Use
`AS_SIMD_WORD_ROUNDED_AVERAGE=0` to disable the fold or
`AS_SIMD_WORD_SCRATCH=0` to keep the scratch globals. Other targets can
enable the fold explicitly with `AS_SIMD_WORD_ROUNDED_AVERAGE=1`.

The five profiles use the same AssemblyScript compiler and `-O3`.
Native SIMD compiles the widened source without as-simd. The SWAR
polyfill uses as-simd with optimization disabled. The prior optimizer
enables optimization while disabling the midpoint fold. Handwritten
SWAR uses two `u64` words and packed subtraction. Automatic SWAR
compiles the widened source with the midpoint fold. The build checks
every byte pair, 32,768 halfword pairs per signedness, unaligned
buffers, and memory-boundary traps. The timed runner checks identical
outputs and retains nine samples per process order. Throughput counts
bytes in one input span.

### M4 Max throughput

Rates are geometric means across the four kernels, in MiB/s. The
JavaScript comparisons against handwriting use separate direct pairs.
The host ran on AC power with background VM activity.

| Runtime | Input | Plain SIMD | SWAR polyfill | Prior optimizer | Handwritten SWAR | Automatic SWAR | Auto vs. hand |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 64 KiB | 22,764 | 36 | 36 | 14,885 | 15,230 | 0.98× |
| V8 | 1 MiB | 23,830 | 37 | 36 | 15,653 | 15,482 | 1.00× |
| JavaScriptCore | 64 KiB | 19,206 | 43 | 43 | 15,161 | 15,174 | 1.00× |
| JavaScriptCore | 1 MiB | 19,525 | 45 | 45 | 15,985 | 16,224 | 1.01× |
| Wago | 64 KiB | 14,358 | 30 | 30 | 10,730 | 10,874 | 1.01× |
| Wago | 1 MiB | 15,011 | 30 | 31 | 12,347 | 12,461 | 1.01× |

The automatic SWAR geomeans were 353–429× the previous SIMD-free
optimizer, which boxed the widened intermediates. At both buffer
sizes, automatic SWAR reached 65–83% of plain SIMD throughput.
[Per-kernel rates](results/swar-midpoints/arm64-summary.jsonl),
[raw samples and host snapshot](results/swar-midpoints/arm64.tar.gz).

The first experiment folded the average while retaining the upper-half
scratch globals. Removing scratch eliminated 11 global accesses per
iteration for the unsigned loops and 20 for the signed loops. The
unsigned automatic and handwritten Wasm loops then had the same
instruction count. The signed automatic loops retained two additional
instructions. The 24-program cohort rebuilt byte for byte across its
nine Wasm build profiles.
[Initial rates](results/swar-midpoints/arm64-global-scratch-summary.jsonl),
[initial raw samples](results/swar-midpoints/arm64-global-scratch.tar.gz).

### Reproduce the SIMD-free comparison

```sh
npm run build:transform
arch=arm64
out=build/word-midpoints
sh corpora/frame-blend/swar-midpoints.sh "$arch" build
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
python3 ~/benchmark-lock.py --wait --owner "as-simd: SIMD-free midpoints" -- \
  sh corpora/frame-blend/swar-midpoints.sh "$arch" measure build/twitter.min.json "$out/wago-build/wago"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results/$arch"
```

Use AssemblyScript 0.28.20 and the [pinned Twitter payload](../README.md#build-the-24-standalone-programs).
The Wago helper checks out the runner's pinned revision from a sibling
Wago repository, configurable with `WAGO_DIR`. For correctness without
timing, also run `node transform/__tests__/word-average.test.mjs`.

To replay the timings, extract `arm64.tar.gz` into an empty directory
and give the extracted `results/arm64` path to the reporter after
building the modules.
## Repeated in-place rounded averages

Two experimental ARM64 schedules recognize the existing byte and halfword
`avgr_u` loops when the destination aliases either input. The `equal`
schedule tests the operands before averaging and skips groups of identical
pixels. The `rounded` schedule tests the actual result before storing.
It treats lanes where the other operand is one smaller as unchanged,
since rounding up leaves the destination unchanged. A run of active groups
resumes the ordinary loop. Bounds and forward overlap checks protect
speculative reads, and the disjoint layout uses its ordinary schedule.

Use `AS_SIMD_STABLE_AVERAGE=equal` or `AS_SIMD_STABLE_AVERAGE=rounded` to
select either experimental schedule in an application. The corpus builds
plain SIMD, the previous optimizer, and both variants. It checks exact
aliases on either side, partial overlap, a dense tail, and writes before
a trap. The Wago runner's `check` order compares outputs without timing.

```sh
root=build/stable-average
size=1048576
export AS_SIMD_BITWISE_SUITE=stable-average AS_SIMD_BUFFER_PHASE=0
export AS_SIMD_OUTPUT_ALIAS=first-input
npm run build:transform
sh corpora/bitmap/build-sparse.sh arm64
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
input="$root/rounded-byte.bin"
node corpora/frame-blend/stable-input.mjs "$input" "$size" 1 rounded
python3 ~/benchmark-lock.py --wait --owner 'as-simd: stable averages' -- \
  sh corpora/bitmap/measure-bitwise-groups.sh arm64 "$input" "$root/results" "$root/wago-build/wago" "$size"
node corpora/bitmap/report-bitwise-groups.mjs arm64 "$input" "$root/results" "$size"
```

Generate the halfword input with width `2` and read the `blendStable16`
row. Use `equal` for identical operands. For `dense` or `dense-tail`, set
`AS_SIMD_STABLE_AVERAGE_SINGLE_PASS=1` when measuring and reporting so
each timed call starts from the original frame.
