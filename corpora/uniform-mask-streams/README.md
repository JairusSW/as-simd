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

To reproduce the outlined sweep on AMD64:

```sh
export AS_SIMD_MASK_RUNS_OUTLINE=1
export AS_SIMD_MASK_RUNS_DIR=build/uniform-mask-outline/x64
atock -t test -- sh -ec '
  npm run build:transform
  sh corpora/uniform-mask-streams/run.sh x64 build
  sh corpora/uniform-mask-streams/run.sh x64 qualify
'
atock -t build -- sh corpora/uniform-mask-streams/run.sh x64 runner
atock -t bench -d 'as-simd: outlined uniform mask streams' -- taskset -c 2 \
  sh corpora/uniform-mask-streams/run.sh x64 measure
sh corpora/uniform-mask-streams/run.sh x64 report
```

Unset both environment variables and omit `qualify` for the inline
SIMD and mixed SIMD/SWAR sweeps.
