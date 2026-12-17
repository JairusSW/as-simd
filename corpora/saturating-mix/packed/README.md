# Signed saturation with SIMD disabled

## Multiply-expanded overflow masks

The AMD64 SIMD-free profiles for JavaScriptCore and V8 use a packed
integer multiply to expand overflow flags before selecting signed
saturation bounds. After shifting the flags to the bottom of each lane,
multiplying by 255 or 65,535 fills each flagged lane. The products occupy
disjoint lanes, so this introduces no carries between them. Computing and
storing one 64-bit word at a time performed better than staging four or
eight words. The fast path retains the existing span and overlap guards.

On the Ryzen 5950X, JavaScriptCore selects the one-word schedule for
signed byte and halfword addition and subtraction. V8 selects it for
addition and retains its previous subtraction path, including its
equal-run optimization. Wago and ARM64 retain their earlier choices.
`AS_SIMD_WORD_SAT_MULTIPLY_MASK=0` restores the previous defaults.

The rate columns show the selected halfword mixing schedule on 1 MiB of
full-range noise. The control gain column covers all three inputs, both
sizes, and both placements. Stock SIMD ran in a separate comparison with
the previous SIMD-free control. Rates are input MiB/s.

| Ryzen runtime | Offset 0 | Offset 1 | Gain over previous SIMD-free mix | Stock SIMD, offsets 0 / 1 |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,835 | 4,999 | 1.03–1.11× | 23,504 / 23,937 |
| JavaScriptCore | 4,881 | 4,899 | 1.07–1.19× | 20,048 / 22,952 |

JavaScriptCore's signed byte subtraction reached up to 1.22× the prior
SIMD-free path. The build checked the selected schedules against every
byte pair, at least 128,000 halfword pairs, overlap cases, and the writes
preceding traps. The [capture](multiply-mask-capture.tar.gz) contains the
Ryzen raw samples, both hosts' modules and reports, the exact input
bytes, revisions, and SHA-256 hashes. The remote result transfer
overwrote the M4 raw files after their reports had been verified, so the
capture contains only the checked reports for M4.

To replay a Ryzen report from the capture:

```sh
out=build/saturation-mask-replay
mkdir -p "$out"
tar -C "$out" -xzf corpora/saturating-mix/packed/multiply-mask-capture.tar.gz
(cd "$out" && shasum -a 256 -c SHA256SUMS)
AS_SIMD_SAT_MODULE_ROOT="$out" AS_SIMD_SAT_PHASE=0 \
  node corpora/saturating-mix/packed/report.mjs x64 "$out/pcm" \
  "$out/capture-x64/phase-0/results-1048576" '' wago 1048576 multiply-mask
```

To rebuild and measure on the selected host, set `arch=arm64` on the Mac
or `arch=x64` on the Ryzen. Use Wago at revision `227dfd64`.

```sh
export AS_SIMD_SAT_EXPERIMENT=multiply-mask
atock -t build -- npm run build:transform
atock -t build -- sh corpora/saturating-mix/packed/stream.sh "$arch" build
atock -t test -- sh corpora/saturating-mix/packed/stream.sh "$arch" verify
atock -t bench -d 'as-simd: packed saturation masks' -e 10m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_SAT_PHASE=$phase sh corpora/saturating-mix/packed/stream.sh "$1" measure "$2"
  done
' sh "$arch" "$WAGO_RUNNER"
```

The harness writes each architecture and placement to its own capture
directory under `build/packed-saturation-stream-multiply-mask`.

## Initial packed schedules

The x64 and ARM64 packed arithmetic profiles lower signed 8- and 16-bit saturating
addition and subtraction to operations on two GP words. Per-lane guard bits
contain the carry or borrow. The resulting overflow flags flip the wrapped
sign and fill the lower bits only on positive overflow. Existing
AssemblyScript SIMD calls select this lowering without source edits when
compiled with `--disable simd`, a matching `AS_SIMD_TARGET`, and
`AS_SIMD_WORD_ARITHMETIC=1`. Set `AS_SIMD_WORD_SIGNED_SATURATION=0` to
measure the previous fallback or `branch` to skip clamping when neither
word overflows.

The corpus compares the previous fallback, native SIMD, the automatic
lowering, and three handwritten GP schedules. It uses 64 KiB of PCM from
the checked-in tone fixture. The loud fixture applies a sixfold gain.
The signed 16-bit difference on that fixture clips about 53% of samples.
The signed 8-bit kernels operate on the same raw bytes as signed samples.
The independent check covers every byte pair, 128,000 halfword pairs,
unaligned addresses, and overlapping spans.

## Ryzen 7 7800X3D

Rates are MiB/s of input on `hub@hub`, combining medians from both module
orders. Each JS pair used its own matched control. Wago ran all variants
in one interleaved comparison.

| Runtime and kernel | Plain SIMD | Previous fallback | Automatic branchless | Automatic with branch |
| --- | ---: | ---: | ---: | ---: |
| V8 signed 8-bit difference | 32,841 | 3,356 | 5,275 | 5,484 |
| JavaScriptCore signed 8-bit difference | 23,747 | 3,067 | 5,111 | 5,196 |
| Wago signed 8-bit difference | 16,885 | 2,720 | 3,983 | 3,752 |
| V8 16-bit mix | 33,433 | 4,869 | 5,265 | 7,898 |
| JavaScriptCore 16-bit mix | 27,647 | 4,537 | 5,343 | 7,464 |
| Wago 16-bit mix | 16,923 | 3,824 | 4,009 | 5,000 |

The branchless signed 8-bit difference reached 1.57×, 1.67× and 1.46×
the previous fallback on V8, JavaScriptCore and Wago, respectively. It
beat the fastest branchless handwritten schedule by 2.8% on V8 and 2.3%
on JavaScriptCore. It reached 89% of that schedule on Wago. The branch
helps the 16-bit mix, where clipping is rare.
For the loud 16-bit difference, the same branch cost about 4% on Wago
relative to the previous fallback, so the default uses the branchless
schedule. [V8 timings](../../results/hub-packed-saturation-node-auto-tone-forward.jsonl),
[JavaScriptCore timings](../../results/hub-packed-saturation-bun-auto-tone-forward.jsonl),
[Wago timings](../../results/hub-packed-saturation-wago-tone-forward.jsonl).

## M4 Max

The branchless lowering accelerated signed byte subtraction by 1.41× on
V8, 1.45× on JavaScriptCore, and 1.31× on Wago for the tone fixture.
It also gained 1.04–1.10× on signed addition and halfword subtraction
across the two fixtures. Rates below are input MiB/s.

| Runtime and kernel | Plain SIMD | Previous fallback | Automatic branchless | Automatic with branch |
| --- | ---: | ---: | ---: | ---: |
| V8 signed 8-bit difference | 47,538 | 5,604 | 7,922 | 8,217 |
| JavaScriptCore signed 8-bit difference | 49,009 | 6,043 | 8,779 | 8,917 |
| Wago signed 8-bit difference | 20,646 | 5,139 | 6,713 | 6,407 |
| V8 16-bit mix | 47,684 | 7,541 | 8,006 | 11,408 |
| JavaScriptCore 16-bit mix | 48,479 | 8,549 | 8,985 | 12,761 |
| Wago 16-bit mix | 19,933 | 6,227 | 6,857 | 8,114 |

The conditional path reached 1.48–1.52× the prior JS fallback on loud
16-bit mixing but fell to 0.98× on Wago loud subtraction. The branchless
schedule is the ARM64 default in the packed arithmetic profile.
The host was on AC power with concurrent VM activity.
[Samples in both orders](arm64-results).

## Reproduce

Use AssemblyScript 0.28.20 and the existing
[Wago stream runner](../../stream-order#reproduce) at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

Replace `x64` with `arm64` to reproduce the M4 run.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  sh corpora/saturating-mix/packed/build.sh x64 "$engine"
done
node corpora/saturating-mix/packed/pcm.mjs build/packed-saturation/pcm
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signed packed saturation' -- \
  sh corpora/saturating-mix/packed/measure.sh x64 build/packed-saturation/pcm \
    build/packed-saturation/results "$WAGO_RUNNER"
node corpora/saturating-mix/packed/report.mjs x64 build/packed-saturation/pcm \
  build/packed-saturation/results '' wago
```

## Store placement and random clipping

The default ARM64 SIMD-free speed profiles select packed saturation
without the experimental arithmetic flag. Eligible halfword addition
stores with advancing pointers branch directly to the write, avoiding a merge of the two
result words. V8 and JavaScriptCore also use this shape for halfword
subtraction. The byte operations and Wago halfword subtraction use
the branchless clamp. The build checks that the default loop bodies
match the timed variants. An additional seeded full-range PCM fixture
checks frequent, irregular clipping.

For 64 KiB halfword mixing on the tone input, the default reached
11,939 MiB/s on V8, 12,715 MiB/s on JavaScriptCore, and 9,299 MiB/s on
Wago. These were 1.49×, 1.51×, and 1.44× the previous SIMD-free path.
On full-range random input the gains were 1.05×, 1.01×, and 1.08×.
Wago's tone subtraction remained faster with the handwritten branch,
while the default branchless clamp handled random clipping better.
The opt-in split-sign schedule (`AS_SIMD_WORD_SIGNED_SATURATION=split`)
was slower across the three runtimes. The host ran on AC power with
active background work. [Per-kernel summary](store-results/arm64-summary.txt),
[raw samples and host snapshot](store-results/arm64.tar.gz).

## Grouping packed saturation across iterations

The ARM64 speed profiles check the three complete buffer spans once and
advance two vectors at a time. The grouped branch tests their combined
overflow flags before writing either vector. The branchless schedule
clamps each word directly. Hazardous overlap, possible traps, shared
memory, and short spans use the original loop.

The measured variants were a two-vector branch, a four-vector branch,
a two-vector branch with a different carry test, and a branchless
two-vector loop. At 1 MiB the selected schedules measured the following
MiB/s on M4 Max. Parentheses show throughput relative to the prior
SIMD-free optimizer. JavaScript used independent module pairs and Wago
rotated all profiles. The machine ran on AC with a background VM.

| Kernel and input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| 16-bit mix, tone | 15,391 (1.40×) | 16,974 (1.34×) | 9,963 (1.10×) |
| 16-bit mix, full-range noise | 9,552 (1.13×) | 9,987 (1.16×) | 7,767 (1.07×) |
| 16-bit difference, full-range noise | 9,727 (1.13×) | 10,173 (1.20×) | 7,949 (1.12×) |
| 8-bit mix, full-range noise | 10,564 (1.25×) | 11,120 (1.23×) | 8,606 (1.12×) |
| 8-bit difference, full-range noise | 10,718 (1.29×) | 10,956 (1.22×) | 8,027 (1.14×) |

The new 16-bit tone mix reached about 1.10× and 1.17× the handwritten
SWAR control on V8 and JavaScriptCore at 1 MiB. Wago reached 0.96×.
Plain SIMD remained faster in all three engines. For 64 KiB
16-bit mixing, the gain over the previous automatic schedule
was 7–19% across the three fixtures and engines.

V8 and JavaScriptCore select the two-vector branch for signed
16-bit add and subtract. Wago selects it for signed 16-bit add,
and uses the branchless schedule for subtract. All three use
the branchless schedule for signed bytes. The shipped guard
also rejects a span covering the entire Wasm32 address space,
where an end cursor could wrap to its starting address. The hot
loops matched the measured instruction sequences after normalizing
Wasm local numbers. The check runs batched calls against an oracle
for all byte pairs and 128,000 halfword pairs. The span tests compare
overlap and writes before traps against native SIMD.
[Measured revisions, Wasm hashes, and raw samples](stream-results/arm64).

Set `AS_SIMD_WORD_SAT_STREAM=0` to restore the earlier schedule. The
explicit `pair`, `quad`, `carry`, and `always` modes isolate the tested
schedules. Build the measured revision from the manifest to replay the
archived samples exactly. The current build includes the additional
address-space guard.

```sh
npm run build:transform
root=build/packed-saturation-stream
sh corpora/saturating-mix/packed/stream.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/saturating-mix/packed/stream.sh arm64 check "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: grouped signed PCM saturation' -- \
  sh corpora/saturating-mix/packed/stream.sh arm64 measure "$root/wago-build/wago"
for size in 65536 1048576; do
  node corpora/saturating-mix/packed/report.mjs arm64 "$root/pcm" "$root/results-$size" '' wago "$size"
done
```

For archive replay, extract the samples and pass the extracted
`results-<size>` directory to the reporter.

## Sampling clipping before the packed PCM loop

The adaptive 16-bit schedule checks four evenly spaced input vectors after
validating the complete input and output spans. If at least three sampled
vectors contain a clipping lane, the loop clamps each packed word directly.
Otherwise it checks the combined overflow flags and skips clamping where
possible. Both schedules preserve the exact signed-saturation result. The
probe uses the same bounds and overlap checks as the earlier grouped loop.

At 1 MiB on full-range noise, the following rates count input MiB/s. The
host was on AC power with VM, indexing, and desktop activity during the
capture. [Raw samples, host snapshots, and per-kernel MiB/s](stream-results/adaptive-arm64.tar.gz).

| Runtime | PCM mix, previous → adaptive | PCM difference, previous → adaptive |
| --- | ---: | ---: |
| V8 | 9,698 → 10,796 | 9,816 → 10,913 |
| JavaScriptCore | 9,604 → 11,017 | 9,975 → 11,115 |
| Wago | 8,111 → 9,600 | 8,219 → 8,682 |

Across the 64 KiB and 1 MiB runs, V8 and JavaScriptCore tone and loud
mixing stayed within 1.1% of the previous schedule. Loud difference gained
3.7–5.4%. ARM64 `-O3` now selects the measured schedule on both engines.
Keeping both loops added 1,400 bytes to the V8 and JavaScriptCore test
modules.
That schedule lost 6.3% on the 1 MiB loud mix on Wago. The Wago profile
uses the separate schedule below.
On full-range noise at 1 MiB, adaptive SWAR reached 30–39% of stock SIMD
throughput for the 16-bit mix. Set `AS_SIMD_WORD_SAT_STREAM=adaptive` to
test it explicitly, or `AS_SIMD_WORD_SAT_ADAPTIVE=0` to restore the prior
ARM64 default.

```sh
npm run build:transform
root=build/packed-saturation-stream-adaptive
export AS_SIMD_SAT_EXPERIMENT=adaptive
sh corpora/saturating-mix/packed/stream.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
sh corpora/saturating-mix/packed/stream.sh arm64 check "$root/wago-build/wago"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: adaptive PCM saturation' -- \
  sh corpora/saturating-mix/packed/stream.sh arm64 measure "$root/wago-build/wago"
for size in 65536 1048576; do
  node corpora/saturating-mix/packed/report.mjs arm64 "$root/pcm" "$root/results-$size" '' wago "$size" adaptive
done
```

Extract the archive into `"$root"` to replay the two reports. The build
checks that V8 and JavaScriptCore's default modules match the measured
adaptive modules byte-for-byte, and checks Wago with adaptive saturation
disabled for this comparison.

## Wago packed halfword clipping

The ARM64 Wago transform samples four staggered vectors after proving
bounds and overlap. For frequently clipped adds it expands packed
overflow flags into a lane mask and constructs the signed limits
directly. For subtracts where all samples are unclipped it tests for
overflow per vector. Below 1 KiB it uses the prior clamp without sampling.
The original store order is preserved on spans that could trap or where
an earlier store could change a later input.

These are input MiB/s on M4 Max at 1 MiB. Each rate combines the medians
from both profile orders.

| 16-bit operation | Input | Plain SIMD | Previous SWAR | Adaptive SWAR |
| --- | --- | ---: | ---: | ---: |
| Mix | Full-range noise | 24,578 | 8,058 | 9,456 |
| Difference | Quiet tone | 24,163 | 8,279 | 9,419 |

The gains at 64 KiB were 8.7% for the noise mix and 19.2% for the quiet
difference. Across both sizes, the other four halfword cases ranged
from 0.984× to 1.054× of the previous optimizer. The build checked all
65,536 byte pairs and 128,000 halfword pairs, including unaligned inputs,
and checked partial writes on trapping and overlapping spans.

The mixed GP and floating-point experiment used one exact binary64
addition or subtraction over 48 packed bits and GP arithmetic for
the remaining lanes. It preserved the same integer results. On the
1 MiB noise mix it reached only 0.78–0.81× the previous SWAR throughput
across V8, JavaScriptCore, and Wago. The Wasm adds two integer-to-float
conversions and one float-to-integer conversion around each packed
floating-point operation.
[Verified rates and raw samples](stream-results/units-arm64.tar.gz).

```sh
npm run build:transform
out=build/packed-saturation-stream-units
export AS_SIMD_SAT_EXPERIMENT=units
sh corpora/saturating-mix/packed/stream.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: packed PCM schedules' -- \
  sh corpora/saturating-mix/packed/stream.sh arm64 measure "$out/wago-build/wago"
for size in 65536 1048576; do
  node corpora/saturating-mix/packed/report.mjs arm64 "$out/pcm" "$out/results-$size" '' wago "$size" units
done
```

Set `AS_SIMD_WORD_SAT_ADAPTIVE=0` to restore the previous Wago loop.

### Mixing floating-point and packed integer arithmetic

`AS_SIMD_WORD_SAT_STREAM=mantissa` moves part of the guarded addition or
subtraction to a floating-point instruction. It handles the low 48 bits
of alternating packed words there and uses integer arithmetic for the
upper bits and the other words. The existing clamp then applies to each
signed lane.

Bitcasts encode the two unsigned guarded values as `2^52 + x` and
`2^51 + y`. Integer lane guards keep the low-word sum below `2^48`
and keep subtraction nonnegative. The addition stays in the range where
the floating-point spacing is one, so the low fraction bits directly
encode the sum. Subtraction produces a value with spacing one half,
so shifting the result bits right once recovers the difference.
Neither path needs integer-to-float conversions or rounded integer
extraction.

The experiment covers signed byte and halfword addition and subtraction,
with quiet tones, loud tones, and full-range noise at both 64 KiB and
1 MiB. All profiles use matching 64-byte buffer alignment. Builds compare
outputs with a scalar oracle and check overlap and writes before a trap.
The mantissa build also checks for floating-point add, subtract, and
bitcast opcodes in the SIMD-free module.

The mantissa schedule remained slower than the grouped integer schedule
on both hosts. At 1 MiB it reached these geometric mean ratios across the
four operations and three inputs. The conversion column compares with the
earlier mixed loop that used integer conversions around each FP operation.

| Host | Runtime | vs. prior SWAR default | vs. mixed loop with conversions |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 0.69× | 0.95× |
| M4 Max | JavaScriptCore | 0.70× | 0.96× |
| M4 Max | Wago | 0.72× | 1.01× |
| Ryzen 5950X | V8 | 1.01× | 0.98× |
| Ryzen 5950X | JavaScriptCore | 0.85× | 1.10× |
| Ryzen 5950X | Wago | 0.97× | 1.08× |

[M4 samples and Wasm hashes](stream-results/mantissa/arm64) ·
[Ryzen samples and Wasm hashes](stream-results/mantissa/x64).

The archives were built from `a25b5a6f`. Rebuild that revision with
AssemblyScript 0.28.20 and extract the two results directories into
`build/packed-saturation-stream-mantissa` to replay the archived samples.

```sh
arch=arm64
out=build/packed-saturation-stream-mantissa
export AS_SIMD_SAT_EXPERIMENT=mantissa
atock -t build -- sh -ec 'npm run build:transform; sh corpora/saturating-mix/packed/stream.sh "$1" build' _ "$arch"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d 'as-simd: mantissa saturation' -- \
  sh corpora/saturating-mix/packed/stream.sh "$arch" measure "$out/wago-build/wago"
for size in 65536 1048576; do
  node corpora/saturating-mix/packed/report.mjs "$arch" "$out/pcm" "$out/results-$size" '' wago "$size" mantissa
done
```

### AMD64 grouped integer saturation

The AMD64 V8 and Wago profiles group signed byte and halfword saturating
adds and subtracts by default. JavaScriptCore selects the group for
signed byte subtraction. This is the `bound` schedule, which computes
the signed clamp from the carry flags in GP registers. It checks spans
and forward overlap before reordering memory operations. Set
`AS_SIMD_WORD_SAT_STREAM=0` to restore the earlier schedule.

At 1 MiB on Ryzen 5950X, these are input MiB/s and ratios versus the
previous SIMD-free profiles, averaged geometrically across the three
inputs. Every selected operation improved in both process orders at
both input sizes.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Signed 16-bit add | 4,023 · 1.11× | — | 3,458 · 1.16× |
| Signed 16-bit subtract | 3,798 · 1.16× | — | 3,489 · 1.16× |
| Signed 8-bit add | 3,987 · 1.10× | — | 3,457 · 1.16× |
| Signed 8-bit subtract | 3,788 · 1.66× | 4,063 · 1.54× | 3,495 · 1.69× |

The rates come from the `bound` variants in the Ryzen archive above.
Stock SIMD remained faster in all four operations.

With a one-byte buffer phase at 1 MiB, signed byte subtraction reached
1.69×, 1.39×, and 1.62× the prior SWAR profiles on V8, JavaScriptCore,
and Wago. Every other selected operation improved in both orders at
that phase. This capture reused the aligned experiment's Wasm binaries.
Set `AS_SIMD_SAT_PHASE=1` for the measurement and report commands to
reproduce the offset.
[Misaligned Ryzen samples](stream-results/mantissa/x64-phase-1).

The new V8 and Wago defaults match the measured `bound` modules
byte for byte. The JavaScriptCore byte subtraction body matches the
measured body, and its other three bodies match the previous profile.

### Indexed saturation on AMD64

The indexed corpus expresses the same signed byte and halfword addition
and subtraction with a nonzero starting index and named vector loads.
The ordered candidate captures both complete inputs before each store.
The bound candidate groups two vectors after checking the spans and
overlap. The staged candidate keeps one packed word live at a time.
Both grouped candidates use the ordered loop for unsafe spans and tails.

The AMD64 V8, JavaScriptCore, and Wago profiles select the staged loop.
At 1 MiB on Ryzen 5950X with 64-byte buffer alignment, these rates and
ratios are geometric means across quiet tone, loud tone, and full-range
noise. The baseline is the prior indexed SWAR profile.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Signed 16-bit add | 4,207 MiB/s · 1.29× | 4,503 MiB/s · 1.33× | 3,347 MiB/s · 1.36× |
| Signed 16-bit subtract | 4,266 MiB/s · 1.33× | 4,670 MiB/s · 1.41× | 3,443 MiB/s · 1.41× |
| Signed 8-bit add | 4,227 MiB/s · 1.44× | 4,485 MiB/s · 1.41× | 3,342 MiB/s · 1.44× |
| Signed 8-bit subtract | 4,266 MiB/s · 1.83× | 4,556 MiB/s · 1.85× | 3,418 MiB/s · 1.86× |

At phase one, signed byte subtraction reached 1.69×, 1.75×, and 1.89×
the previous SWAR profile on the same engines. The staged loop improved
every operation in both process orders at both sizes and phases. Stock
SIMD remained faster. The default modules match the measured staged
modules byte for byte. Set `AS_SIMD_WORD_INDEXED_SATURATION=0` to restore
the prior indexed lowering.
[Raw timings and module hashes](stream-results/indexed-x64/ba4e0e6b).

The range fixture also checks signed vector indexes and byte loops with
unaligned starting indexes, nonmultiple lengths, and wraparound bounds.
Each build compares the scalar results, traps, and preceding writes
against stock SIMD.

```sh
out=build/packed-saturation-stream-indexed-x64
export AS_SIMD_SAT_EXPERIMENT=indexed-x64
atock -t build -- sh -ec 'npm run build:transform; sh corpora/saturating-mix/packed/stream.sh x64 build'
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build"
atock -t bench -d 'as-simd: indexed saturation phases' -- sh -ec '
  out=build/packed-saturation-stream-indexed-x64
  for phase in 0 1; do
    AS_SIMD_SAT_PHASE="$phase" sh corpora/saturating-mix/packed/stream.sh x64 measure "$out/wago-build/wago"
    mkdir -p "$out/phase-$phase"
    mv "$out/results-65536" "$out/results-1048576" "$out/phase-$phase/"
  done
'
for phase in 0 1; do
  for size in 65536 1048576; do
    AS_SIMD_SAT_PHASE="$phase" node corpora/saturating-mix/packed/report.mjs \
      x64 "$out/pcm" "$out/phase-$phase/results-$size" '' wago "$size" indexed-x64
  done
done
```

Rebuild `ba4e0e6b` with AssemblyScript 0.28.20 and extract
`samples.tar.gz` into `build/packed-saturation-stream-indexed-x64` to
replay the archived measurements. The report verifies the fixture,
placement, module hashes, and medians.

### Native SIMD cursor experiment

The cursor profile rewrites eligible indexed loads and stores into advancing
byte pointers. The Wago `-O3` profile selects it for direct signed
saturating add and subtract of two inputs on AMD64. ARM64 selects it for
both byte operations and halfword subtraction. Set
`AS_SIMD_NATIVE_INDEXED_SATURATION=0` to restore the prior selection.
V8 and JavaScriptCore results varied with the kernel and placement.

| Operation | Ryzen 5950X Wago vs. stock SIMD | M4 Max Wago vs. stock SIMD |
| --- | ---: | ---: |
| Signed 16-bit add | 1.73× | 1.25× (experimental) |
| Signed 16-bit subtract | 1.63× | 1.34× |
| Signed 8-bit add | 1.78× | 1.34× |
| Signed 8-bit subtract | 1.79× | 1.34× |

These figures are geometric means of paired throughput ratios across
sizes, alignments, inputs, and process orders. The ARM64 halfword add
experiment averaged 1.00× the prior as-simd profile and regressed in some
placements. The build checks that Wago's selected kernels match the
measured schedules and verifies wraparound, aliases, and writes before
a trap against plain SIMD.

[Raw samples, fixture and module hashes, and input MiB/s reports](stream-results/native-indexed/3c76ea43).
Build revision `3c76ea43` with AssemblyScript 0.28.20 and Wago
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. To replay an archived report,
set `arch` to `arm64` or `x64` and unpack that host's samples beside the
generated fixtures.

```sh
export AS_SIMD_SAT_EXPERIMENT=native-indexed
out=build/packed-saturation-stream-native-indexed
atock -t build -- npm run build:transform
atock -t build -- sh corpora/saturating-mix/packed/stream.sh "$arch" build
tar -xzf "corpora/saturating-mix/packed/stream-results/native-indexed/3c76ea43/$arch/samples.tar.gz" -C "$out"
for phase in 0 1; do
  for size in 65536 1048576; do
    AS_SIMD_SAT_PHASE="$phase" node corpora/saturating-mix/packed/report.mjs \
      "$arch" "$out/pcm" "$out/phase-$phase/results-$size" '' wago "$size" native-indexed
  done
done
```

### Saturation in indexed buffer ranges

The SIMD-free indexed pass now routes a signed byte or halfword add or
subtract over two input streams through the grouped saturation kernel.
V8 and JavaScriptCore sample halfword overflow after the span and
overlap checks. The indexed Wago path clamps one packed word at a time.
Grouping live inputs on Wago exceeded the GP register budget in this
fixture. The existing ordered SWAR loop handles the tail and spans
that could trap or forward earlier stores into later loads.

At 1 MiB on M4 Max, these are input MiB/s for signed 16-bit mixing.
Parentheses compare with the previous allocation-free indexed schedule.

| Runtime | Quiet tone | Loud tone | Full-range noise |
| --- | ---: | ---: | ---: |
| V8 | 16,578 (1.98×) | 16,001 (1.90×) | 10,713 (1.31×) |
| JavaScriptCore | 17,149 (1.88×) | 16,952 (1.84×) | 11,466 (1.26×) |
| Wago | 8,309 (1.14×) | 8,324 (1.13×) | 8,289 (1.14×) |

Across both sizes, all four operations, and all three inputs, gains
ranged from 1.18–2.00× on V8, 1.16–1.94× on JavaScriptCore, and
1.05–1.14× on Wago. Plain SIMD retained higher throughput. For full-range
16-bit mixing at 1 MiB, optimized SWAR reached 0.30–0.31× plain SIMD. The capture ran on AC with
background indexing and desktop activity.

The builds check all 65,536 signed byte pairs and 128,000 signed
halfword pairs against a scalar oracle. They also compare overlapping
buffers and writes before a trap, and validate the SIMD-free Wasm.
The defaults at `08887ddc` match the measured modules at `fc3aa46e`
byte for byte. Set `AS_SIMD_WORD_INDEXED_SATURATION=0` to restore the
previous indexed schedule.
[Indexed AssemblyScript](indexed.ts) ·
[Raw timings and verified summaries](stream-results/indexed/arm64.tar.gz) ·
[Experiment hashes](stream-results/indexed/experiment-sha256.txt) ·
[Default hashes](stream-results/indexed/default-sha256.txt).

```sh
npm run build:transform
root=build/packed-saturation-stream-indexed
export AS_SIMD_SAT_EXPERIMENT=indexed
sh corpora/saturating-mix/packed/stream.sh arm64 build
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: indexed PCM saturation' -- \
  sh corpora/saturating-mix/packed/stream.sh arm64 measure "$root/wago-build/wago"
for size in 65536 1048576; do
  node corpora/saturating-mix/packed/report.mjs arm64 "$root/pcm" "$root/results-$size" '' wago "$size" indexed
done
```

## Scheduling independent saturation masks

The optimizer can also group a cursor loop whose vector loads and
saturating result are kept in local constants. In-place updates use the
same checked loop. A potentially trapping initializer that the store
doesn't use keeps the original loop order.

The `split` sweep compares the current SIMD-free profile with four
branchless schedules. Each computes positive and negative overflow as
separate masks, using the carry from the guarded lane arithmetic. `split-word`
stores each 64-bit result as soon as it is ready. `split-staged`
starts both arithmetic chains in one vector before expanding the
clamp masks and storing either result. `split-pair` and
`split-wide` stage the results from two and four vectors respectively
before storing. The stock SIMD module provides the native reference.

The sweep uses tone, amplified tone, and full-range noise at 64 KiB and
1 MiB. It runs both module orders on V8 and JavaScriptCore. Wago measures
the two schedules that keep at most one vector live. The pinned Wago
revision exhausted its GP registers while compiling `split-pair` on ARM64.
The build also checks byte and halfword results and compares memory and traps
against the native module. Set `AS_SIMD_SAT_PHASE=1` to shift the buffers
by one byte.

```sh
arch=arm64
out=build/packed-saturation-stream-split
atock -t build -- npm run build:transform
atock -t test -- env AS_SIMD_SAT_EXPERIMENT=split sh corpora/saturating-mix/packed/stream.sh "$arch" build
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
atock -t bench -d 'as-simd: packed saturation masks' -e 4m -- \
  env AS_SIMD_SAT_EXPERIMENT=split sh corpora/saturating-mix/packed/stream.sh "$arch" measure "$out/runner/wago"
node corpora/saturating-mix/packed/report.mjs "$arch" "$out/pcm" "$out/results-1048576" "" wago 1048576 split
```

Both hosts used AssemblyScript 0.28.20, Node 26.4.0, Bun 1.4.0,
and Wago at `227dfd64`. Ryzen ran on logical CPU 2. Values below
are geometric means over the four kernels and three signals with
aligned addresses. Throughput uses 1 MiB spans. The speed ratios give
the best single split schedule at each size relative to the current SWAR
profile. V8 and JavaScriptCore pair each candidate separately with that
profile.

| Host and runtime | Stock SIMD MiB/s | Current SWAR MiB/s | Best split at 64 KiB | Best split at 1 MiB |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 37,652 | 12,086 | 0.75× | 0.73× |
| M4 Max JavaScriptCore | 37,852 | 12,436 | 0.79× | 0.79× |
| M4 Max Wago | 24,165 | 8,735 | 0.83× | 0.83× |
| Ryzen 5950X V8 | 22,083 | 3,714 | 0.89× | 0.97× |
| Ryzen 5950X JavaScriptCore | 22,230 | 4,123 | 0.96× | 0.95× |
| Ryzen 5950X Wago | 13,741 | 3,188 | 0.86× | 0.88× |

The largest individual gain was 1.17× on Ryzen JavaScriptCore for
signed byte subtraction on the 1 MiB noise input. The transform keeps
the current schedules as its defaults. The four split schedules can
be selected individually with `AS_SIMD_WORD_SAT_STREAM`.

[Validated rates and raw samples](split-results).

### Unsigned byte and halfword streams

Unsigned saturating add and subtract use the existing packed-word carry
and borrow logic directly inside the checked stream loops. The x64 V8,
JavaScriptCore, and Wago SWAR profiles write each 64-bit result as it is
ready. `AS_SIMD_WORD_UNSIGNED_SAT_STREAM=word` enables this schedule on
other profiles, `pair` computes both vectors in a tile before storing
either, and `0` disables the rule. Both schedules check the complete spans
and reject forward overlap before moving any loads. The original per-vector
order handles the fallback, including stores that cross the end of memory.

The [AssemblyScript fixtures](unsigned.ts) cover byte and halfword add and
subtract through advancing pointers and counted indexed loops. The
correctness check covers all 65,536 unsigned byte pairs, at least 128,000
halfword pairs, and compares output and preceding writes on boundary traps.

At 1 MiB on the Ryzen 9 5950X, geometric means across four kernels showed
these gains with immediate stores. The two measurements cover 64-byte
alignment and a one-byte shift. The throughput columns use the SWAR pairs.
V8 and JavaScriptCore use separate pairs for the stock SIMD shares.

| Runtime | Previous SWAR MiB/s | Immediate stores MiB/s | Speedup vs. previous SWAR | Share of stock SIMD throughput |
| --- | ---: | ---: | ---: | ---: |
| V8 | 4,310 / 3,409 | 6,305 / 5,283 | 1.47× / 1.55× | 29% / 25% |
| JavaScriptCore | 5,870 / 5,167 | 7,129 / 5,740 | 1.22× / 1.13× | 32% / 26% |
| Wago | 4,033 / 3,528 | 4,854 / 4,593 | 1.20× / 1.30× | 32% / 40% |

At 64 KiB, the aligned Wago halfword mix rose from 2,830 to 5,376 MiB/s,
a paired gain of 1.93×. The paired-store profile lost 21% on the aligned
Wago byte mix, while immediate stores improved every kernel and layout
against the previous SWAR lowering. The capture used Node 26.4.0, Bun
1.4.0, and Wago `227dfd64` built with Go 1.27.4, on logical CPU 2.
[Aligned results](stream-results/unsigned/x64-phase-0.md) ·
[Shifted results](stream-results/unsigned/x64-phase-1.md) ·
[Raw samples and hashes](stream-results/unsigned).

```sh
arch=x64
atock -t build -- env GOTOOLCHAIN=go1.27.4 \
  sh corpora/saturating-mix/packed/unsigned.sh "$arch" build
atock -t bench -d 'as-simd: unsigned saturation on V8, JSC, and Wago' -e 90s -- \
  sh corpora/saturating-mix/packed/unsigned.sh "$arch" measure
sh corpora/div-compare/archive.sh "$arch" packed-saturation-unsigned
atock -t test -- sh corpora/saturating-mix/packed/unsigned.sh "$arch" verify
```
