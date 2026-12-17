# Uniform masks in SIMD streams

Bitmap intersection, selector masks, and unsigned minima can skip
whole input streams when a mask stripe is entirely zero or one.
The transform recognizes ordinary AssemblyScript SIMD loops and
replaces checked runs with a bulk fill or copy. It verifies complete
source and destination spans before omitting loads, and permits
disjoint spans and exact aliases. Shared memory, partially overlapping
spans, and accesses that might trap use the ordinary path.

The sampler chooses whether to enter the fast path. Every group in
a skipped run must still pass an exact all-zero or all-one check.
The outlined schedule uses a separate helper for scanning and copying.
The helper reports how many blocks it consumed before the original
loop takes over. The AMD64 V8 and JavaScriptCore defaults use this
schedule for bitmap intersection, byte selection, unsigned byte minimum,
and wrapping halfword multiplication at 1 MiB and above.
Set `AS_SIMD_MASK_RUNS=0` to disable it. The `simd` and `mixed` modes
keep the scanner inline and test groups with SIMD or a combination
of SIMD and 64-bit word operations. `outline` explicitly selects the
outlined SIMD schedule for all seven matched kernels.

## Ryzen results

These are the geometric means for the four selected kernels at 1 MiB.
Each ratio compares outlined Wasm with the prior transform in both
process orders. The two figures cover 64-byte aligned buffers and
buffers offset by one byte. The fixtures are synthetic. The sparse
mask has fifteen zero pages for each dense page. The alternating
mask contains zero, one, and dense pages, and the dense fixture uses
pseudo-random bytes throughout. The two other sources always contain
pseudo-random bytes.

| Runtime | Sparse mask | Alternating mask | Dense mask |
| --- | ---: | ---: | ---: |
| V8 | 1.29–1.31× | 1.09–1.10× | 0.98–0.99× |
| JavaScriptCore | 1.19–1.28× | 1.03–1.04× | 1.00–1.02× |
| Wago | 1.12–1.38× | 0.99–1.22× | 0.85–0.86× |

For aligned sparse 1 MiB input, the outlined bitmap intersection
reached 34,374 MiB/s on V8 and 33,773 MiB/s on JavaScriptCore,
up from 24,018 and 24,569 MiB/s. On unaligned sparse input, the
same map reached 26,941 MiB/s on Wago, up from 15,478 MiB/s.
Wago's default keeps its dense schedule. For unaligned dense
JavaScriptCore input at 1 MiB, outlining brought the seven-map
geometric mean from 0.78× to 1.00× the earlier transform in
separate paired sweeps. The mixed inline scanner lagged the
inline SIMD scanner on the sparse and alternating fixtures.

The [capture](results/ryzen-uniform-mask-streams.tar.gz) preserves the
exact Wasm, fixture hashes, and raw measurements at 64 KiB and 1 MiB.
The benchmark runs stock SIMD, the earlier transform, and each
candidate. Correctness checks compare complete memory contents
and traps, including exact aliases, partial overlap, and masks with
a nonuniform byte after a uniform scalar probe.

```sh
export AS_SIMD_MASK_RUNS_OUTLINE=1
export AS_SIMD_MASK_RUNS_DIR=build/uniform-mask-outline/x64
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/uniform-mask-streams/run.sh x64 build
'
atock -t build -- sh corpora/uniform-mask-streams/run.sh x64 runner
atock -t bench -d 'as-simd: outlined uniform mask streams' -- taskset -c 2 \
  sh corpora/uniform-mask-streams/run.sh x64 measure
sh corpora/uniform-mask-streams/run.sh x64 report
```

Unset both environment variables for the inline
SIMD and mixed SIMD/SWAR sweeps.

## Scalar probes and alternate operands

The caller can check four 64-bit words before entering the scanner.
For a word `x`, unsigned `x + 1 < 2` identifies exactly zero and all
ones. The caller proves those probe loads are in bounds, and the
scanner still checks every byte before replacing work.

`AS_SIMD_MASK_RUNS=gate` probes the original mask operand.
`either` also tries the other operand of a commutative map. Allowing
copies from that alternate operand reduced some left-sparse union
and maximum runs to 0.14–0.29× the earlier outline. The
`absorbing` profile restricts the alternate operand to values that
allow a fill and eliminate the other input entirely. It also
handles a zero left input to bitmap difference, preserving operand
order in its dense path.

For AMD64 V8 and JavaScriptCore, the 1 MiB-and-up defaults for
bitmap intersection, unsigned byte minimum, and wrapping halfword
multiplication use the absorbing profile. Byte selection keeps
the outlined scanner. Wago keeps its opt-in modes.

The paired Ryzen figures below cover both buffer placements at
1 MiB and compare the absorbing profile with the prior transform.
The left-sparse fixture has zero runs on the first input, with a
dense second input. Left-saturated uses all-one runs on the first
input at the same locations.

| Fixture and map | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Left-sparse bitmap intersection | 1.38–1.42× | 1.33–1.39× | 1.13–1.78× |
| Left-sparse bitmap difference | 1.36–1.40× | 1.29× | 1.13–1.26× |
| Left-saturated bitmap union | 1.36–1.41× | 1.27–1.33× | 1.08–1.85× |

V8 bitmap intersection rose from 22,531 to 31,888 MiB/s on aligned
left-sparse input. JavaScriptCore bitmap union rose from 27,510
to 36,849 MiB/s on aligned left-saturated input. The seven-map
dense means stayed within about 2% of the previous outline on all
three runtimes. Wago uses the dense profile by default after regressions with
the outlined schedules on dense input.

The [probe and absorption capture](results/ryzen-mask-probes.tar.gz)
contains exact Wasm, raw timings, and fixture hashes. The first
sweep compares `gate` and `either` at 64 KiB and 1 MiB. The second
compares `absorbing` at 1 MiB. Use the same build, runner, measure,
and report commands with these settings for the second sweep.

```sh
unset AS_SIMD_MASK_RUNS_OUTLINE AS_SIMD_MASK_RUNS_PROBES
export AS_SIMD_MASK_RUNS_ABSORPTION=1 AS_SIMD_PAIRED_SIZES=1048576
export AS_SIMD_MASK_RUNS_DIR=build/uniform-mask-absorbing/x64
```

The `qualify` command uses the absorbing build. It compares each
default helper to the measured Wasm, checks the dispatch cutoff,
and tests aliases and trapping prefixes. For the first sweep,
unset `AS_SIMD_MASK_RUNS_ABSORPTION` and `AS_SIMD_PAIRED_SIZES`,
set `AS_SIMD_MASK_RUNS_PROBES=1`, use a fresh output directory,
and omit `qualify`.

## Separate dense continuation

`AS_SIMD_MASK_RUNS=split` puts the dense continuation of a whole-function
loop in its own Wasm function. The dispatcher forwards the current cursor
and count parameters, including any progress made by the sparse scanner.
The dense function can use its own registers and stack frame. Loops that
need to pass updated locals or execute more code after the loop are
ineligible for this layout.

In the Ryzen 1 MiB sweep, Wago ran the seven dense maps **1.15–1.30×**
as fast as with the absorbing layout. It matched the transform with
mask runs disabled at both alignments. V8 and JavaScriptCore stayed
within 1% of the absorbing layout on dense data.

On the offset-one left-sparse fixture, Wago bitmap intersection
reached **26,460 MiB/s**, versus 14,860 MiB/s with mask runs disabled
and 8,959 MiB/s with stock AssemblyScript SIMD. The paired ratios
were **1.78×** and **2.98×**. The fixture has fifteen all-zero
4 KiB pages per dense page. On aligned right-sparse input,
union, difference, and maximum still ran at 0.84× the mask-disabled
transform because those cases copy the other operand. The split
layout is opt-in.

The [split capture](results/ryzen-mask-split.tar.gz) includes the raw
measurements for five input layouts at both alignments, fixture hashes,
and exact Wasm from all four builds. Use the build, runner, measure,
and report commands above with these settings and omit `qualify`.

```sh
unset AS_SIMD_MASK_RUNS_OUTLINE AS_SIMD_MASK_RUNS_PROBES AS_SIMD_MASK_RUNS_ABSORPTION
export AS_SIMD_MASK_RUNS_SPLIT=1 AS_SIMD_PAIRED_SIZES=1048576
export AS_SIMD_MASK_RUNS_DIR=build/uniform-mask-split/x64
```

## Fill-only dispatch

`AS_SIMD_MASK_RUNS=fill-dispatch` admits only absorbing runs. It fills
the output for those runs and computes every other block with SIMD.
It checks both operands, including the asymmetric zero and all-one
cases of AND-NOT. Once admitted, the helper completes the entire map
and its final partial tile. The caller can return immediately.
`fill-split` also isolates the fallback loop and reuses the exact
dense functions from the earlier split profile.

At 1 MiB, the isolated fallback recovered Wago's dense throughput.
The geometric mean across seven maps was 1.10–1.26× the
non-isolated fill dispatcher and 0.99–1.01× the mask-disabled
transform. On aligned zero-heavy right inputs, avoiding copies
improved union and difference by 19% and 17% versus the earlier
split profile. On the offset-one input, the earlier split profile
was still faster for union, where its copy path happened to pay off.

| 1 MiB case | V8 vs. mask-disabled | JSC vs. mask-disabled | Wago vs. mask-disabled | Wago MiB/s |
| --- | ---: | ---: | ---: | ---: |
| Right-sparse bitmap intersection, offset one | 1.34× | 1.37× | 1.84× | 27,193 |
| Right-saturated bitmap union, offset one | 1.33× | 1.32× | 1.72× | 24,886 |
| Right-saturated bitmap difference, offset one | 1.32× | 1.29× | 1.27× | 26,300 |

The synthetic saturated fixture has fifteen all-one pages per dense
page on the indicated operand. The 128-byte, 4 KiB and 64 KiB
tests measure the fallback below the 1 MiB dispatch threshold.
On aligned 64 KiB inputs, Wago's split profile was up to 7% slower
than the mask-disabled transform. Both fill-only schedules are opt-in.

The [fill captures](results/ryzen-mask-fills.tar.gz) contain both
sweeps, including exact Wasm, raw timings and fixture hashes.
Run build, runner, measure, and report with these settings. Select
`AS_SIMD_MASK_RUNS_FILLS=1` and a fresh directory to replay the first
sweep. Omit the standalone `qualify` command for these profiles.

```sh
unset AS_SIMD_MASK_RUNS_OUTLINE AS_SIMD_MASK_RUNS_PROBES AS_SIMD_MASK_RUNS_ABSORPTION AS_SIMD_MASK_RUNS_SPLIT
unset AS_SIMD_PAIRED_SIZES
export AS_SIMD_MASK_RUNS_FILLS=split
export AS_SIMD_MASK_RUNS_DIR=build/uniform-mask-fill-split/x64
```
