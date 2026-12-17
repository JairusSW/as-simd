# Packed lane arithmetic

The transform lowers magnitude, unsigned saturated arithmetic, min/max,
and comparisons against a constant splat into integer word operations for
SIMD-free `-O3` builds at shrink level zero.

- Magnitude complements negative lanes and adds one to those lanes. The
  complemented input leaves enough room for the add, including at the
  minimum signed value. The same operation is used by the direct SWAR
  fallback for 8-, 16-, and 32-bit lanes. With the transform optimizer
  disabled, the PCM magnitude loop emits ten i64 arithmetic and
  bitwise instructions down from twenty-two.
- Saturated subtraction uses a guard bit to keep the borrow local to each
  lane. It clears the wrapped result where the subtrahend was larger.
- Min/max selects by the same borrow. A comparison against a constant
  splat needs only an addition of the distance to the lane's low-bit
  ceiling and a test of the carry.

The fixtures exercise ordinary lane and generic SIMD calls. An independent
scalar oracle covers all 65,536 byte pairs, all halfword inputs with varied
partners, 32-bit extremes, unaligned and overlapping spans, and traps.

With SIMD enabled, the transform also folds branchless magnitudes
written as `(x ^ sign) + (sign & 1)` into the native lane `abs`.
The sign mask can come from an arithmetic shift or a signed comparison
against zero. The [native magnitude fixtures](native-magnitude.ts)
check signed minima and a trap after the first output store. Run
`node transform/__tests__/lane-magnitude.test.mjs` after building the
transform to reproduce the checks.

`AS_SIMD_WORD_UNIFORM_EXTREMA=1` also uses the carry-based comparison for
integer min/max against a constant splat. The resulting lane mask selects
the bound or the input. The checks cover signed and unsigned bounds,
both operand orders, overlap and trapping spans.

### Generic unsigned lanes

The SIMD-free transform keeps generic unsigned wrapping arithmetic,
equality, population counts, and splats in packed words. The generic
unsigned `v128.abs<T>` is an identity, matching native AssemblyScript.
The direct fallback preserves both words, including lanes with their
high bit set.

Four ordinary AssemblyScript kernels exercise byte and PCM residuals,
integer tag masks, and the 64-bit MurmurHash3 finalizer over independent
words. The SIMD-free optimized builds contain no vector allocations.
The test compares outputs across native SIMD, the previous word
lowering, handwritten code, and the optimized lowering. It also checks
the observable output prefix when a load or store traps.
[AssemblyScript kernels](generic-unsigned.ts).

The optimized ARM64 Wasm is byte-identical for the V8, JavaScriptCore,
and Wago profiles. In the previous transform, each residual and tag
loop has three allocation call sites. The fingerprint loop has
eleven calls to an allocator or an allocating helper. The optimized
loops have zero such calls.

At 1 MiB, the four optimized kernels ran 57–292× faster than the
previous allocating SIMD-free lowering across the three engines. Plain
SIMD still led byte and PCM residuals and tag masks in all three.
The fingerprint comparison on M4 Max follows. Rates are input MiB/s.

| Engine | Optimized SWAR | Plain SIMD | SWAR / SIMD | SWAR / previous fallback |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,067 | 10,813 | 0.38× | 77.90× |
| JavaScriptCore | 18,462 | 12,469 | 1.48× | 292.20× |
| Wago | 6,683 | 10,231 | 0.65× | 150.22× |

JavaScript compares the native and fallback baselines in separate paired
runs. The host ran on AC with background desktop and VM activity.
The archive includes both sizes, both module orders, host snapshots,
per-kernel rates, source revisions, and input and module hashes.
[Raw samples and comparison manifest](results/arm64-generic-unsigned.tar.gz).

```sh
npm run build:transform
sh corpora/word-lane-algebra/generic-unsigned.sh build
sh corpora/json-as/digit-runs/build-wago.sh build/generic-unsigned/wago-build corpora/stream-order/wago.go
sh corpora/word-lane-algebra/generic-unsigned.sh check
python3 ~/benchmark-lock.py --wait --owner 'as-simd: generic unsigned SIMD and SWAR comparisons' -- \
  sh corpora/word-lane-algebra/generic-unsigned.sh measure
sh corpora/word-lane-algebra/generic-unsigned.sh report
```

Set `AS_SIMD_WORD_UNSIGNED_GENERICS=0` to compare with the previous
optimizer's lowering. Both SIMD-free profiles include the unsigned
absolute-value correctness fix.

### Generic unsigned comparisons and extrema

Generic integer min/max and ordered comparisons can keep mutable vector
locals in two packed words. The SIMD-free object allocations disappear
from the [pixel gate, depth limit, and record range kernels](generic-ordered.ts).
At 1 MiB, these three loops ran 51–90× faster than the previous SIMD-free
transform. Their optimized SWAR rates ranged from 5,169 to 10,081 MiB/s.
Plain SIMD still led these SWAR paths on every engine.

Both backends also remove a constant min/max bound before an ordered
comparison when clipping cannot change which side of the threshold a
lane occupies. Signed and unsigned 8-, 16-, and 32-bit lanes use the same
rule. The rewrite retains the input and its evaluation order. The sensor
alarm loses both clamp instructions. Matrix checks cover strict and
inclusive predicates, either operand order, and bounds next to the
threshold. Buffer checks compare tails, aliases, and trap prefixes.

Sensor alarm rates are input MiB/s on M4 Max. The as-simd column uses
the SIMD-enabled default, including its loop optimizations.

| Engine | 64 KiB plain SIMD | 64 KiB as-simd | 1 MiB plain SIMD | 1 MiB as-simd |
| --- | ---: | ---: | ---: | ---: |
| V8 | 35,033 | 71,259 (2.03×) | 35,144 | 56,690 (1.61×) |
| JavaScriptCore | 51,837 | 101,860 (1.96×) | 53,549 | 64,828 (1.21×) |
| Wago | 23,795 | 46,120 (1.94×) | 26,956 | 56,637 (2.10×) |

The SIMD-free control disables ordered generic local splitting and
threshold folding. Use `AS_SIMD_WORD_ORDERED_GENERICS=0` or
`AS_SIMD_EXTREMA_THRESHOLD=0` to isolate either rewrite. The capture
records background desktop and VM activity on AC power.
[Raw samples, module hashes, and replay summaries](results/arm64-generic-ordered.tar.gz).

```sh
npm run build:transform
export AS_SIMD_GENERIC_SUITE=generic-ordered
sh corpora/word-lane-algebra/generic-unsigned.sh build
sh corpora/json-as/digit-runs/build-wago.sh build/generic-ordered/wago-build corpora/stream-order/wago.go
sh corpora/word-lane-algebra/generic-unsigned.sh check
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ordered SIMD lane lowering' -- \
  sh corpora/word-lane-algebra/generic-unsigned.sh measure
sh corpora/word-lane-algebra/generic-unsigned.sh report
```

### Combining selected lane masks

An integer OR, XOR, or AND of selected SIMD lane masks can extract its
result after the SIMD combination. Complementary selections use a
vector select. Matching selections and intersecting AND masks use the
corresponding vector Boolean operation. The rewrite keeps both operands
in their original evaluation order. Checks cover noncanonical input
bits, every lane width, and traps after an earlier memory write.

The [four kernels](generic-bitmasks.ts) reproduce the width mask from
UTF-16 encoding, the escape mask from JSON string scanning, and two
flag filters. Every transformed kernel goes from two lane-mask
extractions per input block to one. The tested program bodies use the
ordinary AssemblyScript `bitmask` intrinsics and integer operators.

Rates are input MiB/s at 1 MiB on M4 Max. Parentheses give the speedup
over plain SIMD from the direct comparison.

| Kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| UTF width fields | 25,316 (1.76×) | 21,230 (1.62×) | 19,257 (1.67×) |
| JSON escape candidates | 17,962 (1.71×) | 15,904 (1.46×) | 17,513 (1.66×) |
| Changed flags | 30,431 (1.85×) | 26,581 (1.77×) | 16,636 (1.57×) |
| Shared flags | 34,122 (1.83×) | 25,811 (1.93×) | 16,206 (1.64×) |

The rewrite itself improved the four kernels 1.36–1.72× against the
same transform with the mask pass disabled. In direct handwritten
comparisons at 1 MiB, the optimized loops reached 1.01–1.39× the
handwritten implementations. Both module orders showed gains over the
transform control. The capture records background desktop and VM activity
on AC power. [Raw timings, hashes, and replay summaries](results/arm64-generic-bitmasks.tar.gz).

The ARM64 `-O3` profiles select the rewrite for V8, JavaScriptCore, and
Wago. The default builds of these four kernels match the timed candidate
byte for byte. The original 24-program cohort and the pinned full utf-as
transcoder also rebuilt byte for byte with the rule enabled and disabled.
Use `AS_SIMD_BITMASK_ALGEBRA=0` to compare against the previous transform.

Complete json-as quoting of the three minified documents matched the
reference outputs. The table gives MiB/s of UTF-8 input with the rule
enabled. Ratios compare the same transform with the rule disabled.

| Document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 19,150 (0.99×) | 18,957 (0.99×) | 4,764 (1.06×) |
| CITM Catalog | 2,233 (1.08×) | 1,935 (1.10×) | 1,282 (1.03×) |
| Twitter | 3,137 (1.05×) | 2,787 (1.10×) | 1,907 (1.06×) |

The quoting check uses [the json-as driver](../json-as/run.mjs) with
the same compiler and upstream revision in both profiles. The archive
pins json-as and the input hashes, includes the Wago wrapper for the
shared [serialization runner](../json-as/window-scan/wago.go), and keeps
both module orders and the host snapshots.
[Full-document receipts](results/arm64-json-quote-bitmasks.tar.gz).

```sh
npm run build:transform
export AS_SIMD_GENERIC_SUITE=generic-bitmasks
sh corpora/word-lane-algebra/generic-unsigned.sh build
sh corpora/json-as/digit-runs/build-wago.sh build/generic-bitmasks/wago-build corpora/stream-order/wago.go
sh corpora/word-lane-algebra/generic-unsigned.sh check
python3 ~/benchmark-lock.py --wait --owner 'as-simd: selected lane masks' -- \
  sh corpora/word-lane-algebra/generic-unsigned.sh measure
sh corpora/word-lane-algebra/generic-unsigned.sh report
```

### Accumulating packed predicates

The ARM64 speed profiles for V8, JavaScriptCore, and Wago fuse wrapping
integer additions and subtractions of comparison masks in SIMD-free
builds. `AS_SIMD_WORD_PREDICATE_COUNTERS=0` disables this lowering, and
`1` enables it on other SIMD-free speed profiles. The pass keeps a
single high bit per 8-, 16-, or 32-bit lane through Boolean combinations,
then uses guarded arithmetic to update the counters by one. Signed and
unsigned comparisons keep their original order, including comparisons
against literal splats. The pass also keeps self-updating vector locals
and their pairwise widening reductions in word locals when all reads and
writes can use that representation. A zero-initialized counter can use
one ordinary word addition per half when the loop cannot increment any
lane past its maximum. The proof covers constant trip limits and limits
capped by the builtin `min<u32>`. Set `AS_SIMD_WORD_COUNTER_BOUNDS=0` to
retain the carry guards while testing the rest of the pass.

When an unsigned byte or halfword widening feeds only a full horizontal
sum, the pass sums the original words directly. It keeps each partial sum
within a widened field and uses a multiply to collect all the fields.
Set `AS_SIMD_WORD_COUNTER_SUMS=0` to retain the widening and extraction
sequence.

For the ARM64 V8 speed profile, TurboFan's static instruction count
went from 92 to 78 for line-break counters, 88 to 77 for clipped PCM,
and 102 to 97 for unsigned 32-bit range counters. The UTF-8 leading-byte
counter went from 1,728 to 208 static instructions when the counters moved
to word locals, to 190 after removing the carry guards, and to 149 with
the packed sum. Its Wasm function has zero calls or global accesses.
Plain SIMD emits 111 static instructions for that function. The oracle
and plain SIMD match for unaligned and overlapping buffers, wraparound,
UTF-8 accumulator flushes, and traps. Wago's output checks cover the three
profiles at 64 KiB and 1 MiB. The timed `auto` modules match the rebuilt
ARM64 defaults byte for byte. The AMD64 defaults match the control.

At 1 MiB on M4 Max, these are input MiB/s from the previous SIMD-free
optimizer to the new default. The final column gives the new SWAR
throughput relative to plain SIMD for the UTF-8 kernel.

| Runtime | Line breaks | Clipped PCM | Unsigned range | UTF-8 leading bytes | UTF-8 vs plain SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 7,239 → 9,638 | 7,388 → 9,854 | 5,413 → 5,953 | 147 → 16,104 | 0.41× |
| JavaScriptCore | 8,264 → 10,713 | 8,384 → 12,222 | 6,317 → 6,755 | 175 → 19,523 | 0.46× |
| Wago | 6,244 → 6,650 | 6,968 → 8,338 | 4,066 → 5,273 | 120 → 13,866 | 0.49× |

Plain SIMD led all four kernels. JavaScript rates versus plain SIMD come
from separate direct pairs. The host ran on AC with background VM and
desktop activity. [Verified rates](results/arm64-predicate-counters.jsonl),
[raw samples and host snapshots](results/arm64-predicate-counters.tar.gz).

```sh
node transform/__tests__/word-predicate-counters.test.mjs
arch=arm64
sh corpora/word-lane-algebra/build.sh "$arch" counters
out=build/word-predicate-counters
node corpora/alu-mix/native-instructions.mjs \
  "$out/$arch/v8/control.wasm" "$out/$arch/v8/auto.wasm"
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed predicate counters' -- \
  env AS_SIMD_HALFWORD_SUITE=word-predicate-counters AS_SIMD_BUFFER_PHASE=0 \
  sh corpora/dot/measure-halfword.sh "$arch" build/twitter.min.json "$out/results/$arch" "$out/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out/results/$arch"
```

`AS_SIMD_WORD_UNIFORM_SATURATION=1` specializes unsigned byte and halfword
saturating add/subtract against a constant splat. The bound's top bit
selects the carry or borrow formula for the whole word. The edge fixture
checks both halves of each unsigned range and includes the luma
brightening constant. For the ARM64 V8 luma-brightening build, the
function's packed integer arithmetic fell from 26 to 22 Wasm instructions.

The current add lowering uses the three high-bit inputs both to detect
carry-out and to form the saturated result's high bit. The carry mask
then fills just the low bits. With a constant subtraction, the lane's
high bit can only survive when the input is in its high half, the
constant is in its low half, and the low bits subtract without borrowing.
The luma brightening kernel at `7df9c680` emitted 26 `i64` arithmetic and
bitwise instructions in the ARM64 V8 SWAR build. The revised kernel emits
24 with the same count of loads and stores. Run
`node transform/__tests__/word-saturation.test.mjs` to check general add
and uniform add/sub against all byte pairs and 128,000 halfword pairs each.

### Unsigned subtraction between two packed inputs

For an arbitrary right operand, the guarded subtraction computes the low
bits and marks the lanes that needed no low-bit borrow. The SWAR lowering
combines those flags with the two input top bits to form the clamped low
bits and output top bit directly. In the ARM64 V8 SIMD-free build this
reduces each straight-line `sub_sat_u` kernel from 38 to 30 64-bit
arithmetic and bitwise instructions, for both byte and halfword lanes.
`node transform/__tests__/word-saturation.test.mjs` also checks the
nonuniform subtraction against every byte pair and 128,000 halfword pairs.

### Signed saturation with a constant bias

The optimizer also rewrites signed 8- and 16-bit saturating add and
subtract against a literal splat. It computes the constant's direction
and magnitude at compile time, flips each input lane's sign bit, and
uses the unsigned packed clamp in that biased representation. This
preserves the minimum signed constants, including `x - (-32768)`.
Subtractions with the constant on the left keep their original lowering.

At 1 MiB on M4 Max, the SIMD-free schedules reached these input rates
in MiB/s. Arrows compare with the general signed packed operation.

| Runtime | Brighten signed bytes | Darken signed bytes | Remove 16-bit PCM bias | Restore 16-bit PCM bias |
| --- | ---: | ---: | ---: | ---: |
| V8 | 10,207 → 12,414 | 10,274 → 10,362 | 6,424 → 11,558 | 6,392 → 12,408 |
| JavaScriptCore | 9,349 → 9,366 | 13,864 → 13,632 | 8,130 → 9,227 | 8,125 → 9,167 |
| Wago | 8,346 → 10,048 | 7,437 → 8,487 | 5,097 → 8,627 | 5,111 → 10,067 |

The ARM64 V8 and Wago speed profiles emit their measured builds by
default. ARM64 JavaScriptCore selects the measured lowering for
16-bit lanes. Its 8-bit kernels keep their previous code, since those
results were flat or slightly slower. Plain SIMD reached
24,817–57,720 MiB/s across the same inputs. The AC-powered capture
recorded background VM and Docker activity. Both architectures
passed exhaustive byte and halfword input checks, overlap checks,
and writes-before-trap checks. [Raw samples](results/signed-uniform-saturation/arm64).

```sh
npm run build:transform
arch=arm64
out=build/signed-uniform-saturation/results/$arch
sh corpora/word-lane-algebra/build.sh "$arch" signed-bias
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signed constant biases' -- \
  env AS_SIMD_HALFWORD_SUITE=signed-uniform-saturation sh corpora/dot/measure-halfword.sh \
  "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Use `AS_SIMD_WORD_UNIFORM_SATURATION=0` to disable the new lowering
or `1` to test it on another profile.

### Fusing two constant clamp bounds

The ARM64 V8 and JavaScriptCore speed profiles recognize a nested
integer min and max over literal splats. The upper and lower masks use the
same packed word, allowing the two comparisons to proceed independently.
The guards require the same lane type and ordered bounds before replacing
the original operations. The test corpus exercises both expression
orders, signed and unsigned 8-, 16- and 32-bit lanes, equal and reversed
bounds, and a runtime bound that retains the original operations.

At 1 MiB on M4 Max, the fused SIMD-free loop improved on two individually
optimized packed extrema by **7–18% on V8** and **4–6% on JavaScriptCore**.
PCM limiting reached **7,339 MiB/s** on V8 and **8,299 MiB/s** on
JavaScriptCore. Wago's changes ranged from −7% to +2%, so the profile
keeps its prior lowering. Set `AS_SIMD_WORD_UNIFORM_CLAMP=0` to disable
fusion or `1` to test it on another profile. The AC-powered capture
recorded background VM and Docker activity. [Raw samples](results/uniform-clamp-levels/arm64).

```sh
arch=x64
out=build/uniform-clamp-levels/results/$arch
sh corpora/word-lane-algebra/build.sh "$arch" clamp-levels
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed clip levels' -- \
  env AS_SIMD_HALFWORD_SUITE=uniform-clamp-levels sh corpora/dot/measure-halfword.sh \
  "$arch" build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

The benchmark compares the fused schedule with two individually
optimized packed extrema and conventional SIMD on video luma, signed
pixels, PCM, and unsigned sensor levels.

### Packed streams with per-channel limits

SIMD-free speed builds group four vectors at a time when a literal
clamp has different limits across its lanes. Set
`AS_SIMD_WORD_CLAMP_STREAM=0` to disable the pass.
`AS_SIMD_WORD_CLAMP_STREAM=4` also enables the experimental schedule for
shared bounds. The matcher accepts integer `min` and `max` over literal
splats or constructors.
It checks that each lower limit is at most its corresponding upper
limit. It handles advancing pointers and indexed loops with local
temporaries. Spans that can trap and overlaps where a write could affect
a later load use the original vector order with one packed load pair
before each store.

The [AssemblyScript fixtures](clamp-stream.ts) include four shared-bound
clamps, camera channels with separate black and white levels, and
independent PCM limiters. The checks include lane boundaries, exact
aliases, shifted overlaps and preservation of earlier writes on traps.

At 1 MiB per call, the explicit four-vector build produced these paired
speedups over the preceding SWAR build. Each result combines two
alignments and both module orders. The module with explicit scheduling
also includes the four shared-bound fixtures. The default build is
checked separately for output parity and schedule selection.

| Host and engine | Camera channels | PCM channels |
|---|---:|---:|
| M4 Max V8 | 67.9× | 65.6× |
| M4 Max JavaScriptCore | 45.5× | 49.2× |
| M4 Max Wago | 48.3× | 42.7× |
| Ryzen 5950X V8 | 88.8× | 83.5× |
| Ryzen 5950X JavaScriptCore | 54.7× | 53.1× |
| Ryzen 5950X Wago | 83.4× | 79.4× |

The camera kernel reached 7,698 MiB/s on M4 V8 and 3,386 MiB/s on
Ryzen V8. Across these two kernels and all three engines the
explicit SWAR build ran at 9–40% of stock SIMD at 1 MiB.
[M4 raw samples](results/clamp-stream/arm64.tar.gz).
[Ryzen raw samples](results/clamp-stream/x64.tar.gz).

```sh
arch=arm64 # or x64
root="build/clamp-stream/$arch"
atock -t build -- env PATH="$PATH" GOTOOLCHAIN=go1.27.4 sh -ec '
  npm run build:transform
  sh corpora/word-lane-algebra/clamp-stream.sh "$1" build
  sh corpora/json-as/digit-runs/build-wago.sh "$2/runner-build"
  mkdir -p "$2/runner"
  cp "$2/runner-build/wago" "$2/runner/wago"
' sh "$arch" "$root"
atock -t bench -d 'as-simd: packed clip streams' -e 2m -- \
  env PATH="$PATH" sh corpora/word-lane-algebra/clamp-stream.sh "$arch" measure
for phase in 0 1; do
  node corpora/word-lane-algebra/report-clamp-stream.mjs "$root" "$phase"
done
```

## Throughput

MiB/s at 1 MiB per call. Each arrow compares the previous SIMD-free
transform with the new default. Rates combine medians from fresh
processes with opposite module orders.

| Host and engine | PCM magnitude | Image threshold | Luma brightening | Horizontal maximum |
| --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | 7,653 → 12,069 | 6,892 → 9,877 | 5,603 → 6,659 | 2,151 → 2,491 |
| Ryzen JavaScriptCore | 9,023 → 12,276 | 8,191 → 12,053 | 6,607 → 8,162 | 2,175 → 2,659 |
| Ryzen Wago | 6,319 → 7,765 | 5,223 → 7,671 | 5,088 → 5,601 | 1,840 → 1,976 |
| M4 V8 | 14,022 → 17,134 | 10,969 → 13,398 | 10,776 → 11,966 | 4,363 → 4,710 |
| M4 JavaScriptCore | 15,300 → 21,001 | 15,222 → 20,148 | 11,039 → 13,762 | 4,470 → 5,200 |
| M4 Wago | 11,593 → 13,637 | 8,262 → 12,064 | 7,957 → 8,548 | 3,430 → 3,697 |

The geometric mean across all 24 programs gained 2.5–4.9% at 1 MiB.
Plain SIMD remains faster for the four kernels. The raw measurements
include plain SIMD, the handwritten implementations, and the two
individually enabled profiles. [Raw samples](results).

## Native magnitude fusion

At 64 KiB on M4 Max, the generated loops reached the following MiB/s.
Each ratio compares with plain AssemblyScript compiled from the same
source. The control adds as-simd's other passes and disables magnitude
fusion. The handwritten baseline uses four direct `abs` operations per
loop group.

| Engine | PCM, 16-bit | Residual, 32-bit | Magnitude, 64-bit |
| --- | ---: | ---: | ---: |
| V8 | 69,907 (1.67×) | 72,688 (1.47×) | 72,502 (1.76×) |
| JavaScriptCore | 98,801 (2.15×) | 104,122 (2.12×) | 100,813 (2.11×) |
| Wago | 31,859 (1.45×) | 31,817 (1.42×) | 31,744 (4.44×) |

On Wago, fusion alone improved the control by 14–18% across both
sizes. At 1 MiB, the 64-bit loop reached **36,832 MiB/s**, or **5.01×
plain SIMD**, and all three generated loops stayed within 1.3% of
handwritten SIMD. JavaScriptCore's 1 MiB PCM loop reached 59,608 MiB/s,
about 12% below its handwritten comparison. The host ran on AC power.
JavaScript snapshots record background Go compilation as well as VM
and desktop activity. [Raw samples](results/native-magnitude/arm64).

```sh
sh corpora/word-lane-algebra/native-magnitude.sh arm64 build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: fused magnitude' -- \
  sh corpora/word-lane-algebra/native-magnitude.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/native-magnitude/results/arm64
```

### Schedule after removing dead sign masks

The ARM64 V8 and Wago profiles simplify the magnitude loop before
scheduling it. This exposes direct load, magnitude, and store sequences
to the existing loop and alignment rules. At 1 MiB with disjoint
buffers, the M4 Max produced the following MiB/s. Percentages compare
against the same build with magnitude fusion and its original scheduling
order. Phase is the buffer address modulo 64.

| Runtime and phase | PCM, 16-bit | Residual, 32-bit | Magnitude, 64-bit |
| --- | ---: | ---: | ---: |
| V8, 0 | 55,196 (+12%) | 55,180 (+14%) | 54,610 (+12%) |
| V8, 4 | 54,969 (+40%) | 57,256 (+41%) | 56,835 (+42%) |
| JavaScriptCore, 0 | 69,800 (+16%) | 68,402 (−4%) | 67,959 (−4%) |
| JavaScriptCore, 4 | 51,572 (+0.3%) | 51,351 (−0.8%) | 52,110 (+1.4%) |
| Wago, 0 | 42,408 (+14%) | 42,994 (+15%) | 42,287 (+14%) |
| Wago, 4 | 45,278 (+21%) | 37,628 (+2%) | 37,840 (+2%) |

JavaScriptCore retains its previous schedule. The V8 and Wago defaults
emit the measured Wasm. The paired V8 gains at phase 4 appeared in both
orders. The host ran on AC with a background VM and Go compilation
recorded in some phase-0 snapshots.
[Phase 0 samples](results/native-magnitude-compose/phase-0),
[phase 4 samples](results/native-magnitude-compose/phase-4).

Use `AS_SIMD_MAGNITUDE_SUITE=native-magnitude-compose` in the build and
measurement commands above. Set `AS_SIMD_BUFFER_PHASE` to 0 or 4 for
both capture and reporting. Set `AS_SIMD_MAGNITUDE_BYTES=1048576` to
repeat this capture and `AS_SIMD_MAGNITUDE_RESULTS` to choose the output
directory. Set `AS_SIMD_MAGNITUDE_CLEANUP=0` to keep the original
scheduling order or `1` to try cleanup on another profile.

## Reproduce

Use the [pinned compiler and Twitter payload](../README.md#build-the-24-standalone-programs)
and the [Wago stream runner](../stream-order#reproduce) from revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Set
`WAGO_STREAM_RUNNER` to the executable.

```sh
npm run build:transform
arch=x64
input=build/twitter.min.json
out=build/word-lane-algebra/receipts
sh corpora/word-lane-algebra/build.sh "$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed lane arithmetic' -- \
  sh corpora/word-lane-algebra/measure.sh "$arch" "$input" "$out" "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs "$input" "$out"
```

Use `arch=arm64` on Apple Silicon. Set `AS_SIMD_WORD_LANE_ALGEBRA=0`
to isolate the change. The `core` setting enables magnitude and unsigned
saturation. The `compare` setting enables min/max and constant
comparisons. The report checks binary and input hashes and recomputes
rates from both module orders. Pass `corpora/word-lane-algebra/results`
as the receipt directory to verify the archived capture.
