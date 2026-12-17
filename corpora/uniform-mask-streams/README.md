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
