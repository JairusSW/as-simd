# Sliding integer box filters

The transform finds rectangular sums written with AssemblyScript SIMD
loads and vector adds. It sums each vertical column once, then builds
the horizontal window from disjoint partial sums. Partial vectors that
extend into the next group stay live across iterations. Reassociating
wrapping integer addition preserves every lane, including when the
filter applies a rounding bias and right shift to the completed sum.
The 4×7 loop uses four new vector loads per output vector after seeding,
down from 28 loads in the direct implementation.
Bounds and overlap checks gate the scheduled loop. The original loop
handles unsafe overlap, potentially trapping spans, and the tail.

The corpus covers a rounded 4×4 blur for byte pixels held in halfword
lanes, and wrapping 4×5 byte, 4×7 halfword, and 4×3 word sums.
Full-width test inputs also exercise wraparound in the blur.
The handwritten implementation rolls
the vertical column sums and explicitly adds the horizontally shifted
vectors. The scalar oracle checks all memory, including may-alias
rows, overlapping output, and writes preceding a trap.

Both hosts used AssemblyScript 0.28.20, Node 26.4.0, Bun 1.4.0,
and Wago `227dfd64`. The Ryzen task ran on logical CPU 2. The
table gives the geometric mean across the four filters at 1 MiB per
row. Throughput is per row, and the JavaScript rates against handwritten
SIMD come from separate pairs.

| Host and runtime | Schedule | Aligned MiB/s | vs. stock | vs. handwritten | Unaligned MiB/s | vs. stock | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | Four, indexed | 20,419 | 4.14× | 1.10× | 16,297 | 3.61× | 1.07× |
| M4 Max JavaScriptCore | Four, indexed | 21,032 | 4.14× | 1.12× | 17,052 | 3.62× | 1.07× |
| M4 Max Wago | Four, indexed | 16,202 | 4.25× | 1.37× | 14,965 | 3.96× | 1.35× |
| Ryzen 5950X V8 | Four, cursors | 13,362 | 2.58× | 1.10× | 12,908 | 2.74× | 1.21× |
| Ryzen 5950X JavaScriptCore | Two, cursors | 12,261 | 2.28× | 1.31× | 10,488 | 2.21× | 1.19× |
| Ryzen 5950X Wago | Four, cursors | 5,454 | 1.83× | 1.27× | 7,569 | 2.27× | 1.27× |

The selected schedules cover all 16 combinations of kernel, size,
and alignment on each runtime. They met 1.5× stock SIMD and matched
or exceeded the handwritten implementation in each combination.
The best single result was the aligned 4×7 halfword sum on M4 Wago
at 15,893 MiB/s and 6.20× stock SIMD.
[Full rates, hashes, and raw samples](results).

```sh
arch=arm64
out=build/box-sums/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/run.sh build "$arch"
atock -t test -- sh corpora/box-sums/run.sh verify "$arch"
atock -t bench -d 'as-simd: aligned and unaligned box filters' -e 3m -- sh -ec '
  sh corpora/box-sums/run.sh measure "$1"
  AS_SIMD_PAIRED_PHASE=1 AS_SIMD_PAIRED_RESULTS="$2/phase-1" sh corpora/box-sums/run.sh measure "$1"
' sh "$arch" "$out"
node corpora/box-sums/report.mjs "$out/results" "$out"
node corpora/box-sums/report.mjs "$out/phase-1" "$out" 1
```

Use `AS_SIMD_NATIVE_BOX_SUM=0` to disable the optimization or
`1`, `2`, `4`, and `4-index` to set a schedule explicitly.

### Default native SIMD build

With the transform enabled and no engine setting, dense rectangular
and separable filters get a two-output rolling schedule when it removes
at least eight vector loads per output. The same Wasm works across
engines and architectures. The original loop handles short buffers,
overlap that could affect later loads, and potentially trapping spans.

The same Wasm module ran on the M4 Max and Ryzen 5950X. At 1 MiB per
row the speedups below span the three wide filters. The Ryzen task
used logical CPU 2.
[M4 samples and modules](results/portable-native-arm64-samples.tar.gz) ·
[Ryzen samples and modules](results/portable-native-x64-samples.tar.gz).

| Host | vs. stock SIMD | vs. handwritten SIMD |
| --- | ---: | ---: |
| M4 Max | 6.29–11.62× | 3.48–4.82× |
| Ryzen 5950X | 4.80–8.99× | 1.41–2.31× |

```sh
arch=arm64
out=build/portable-native-box-sums/$arch
atock -t build -- npm run build:transform
AS_SIMD_BOX_PORTABLE=1 atock -t build -- sh corpora/box-sums/run.sh build-wide "$arch"
AS_SIMD_BOX_PORTABLE=1 atock -t bench -d 'as-simd: default native box filters' -- sh corpora/box-sums/run.sh measure-wide "$arch"
node corpora/box-sums/report.mjs "$out/results" "$out" 0 wide
```

## Sparse integer stencils

The [sparse stencil corpus](grouped.ts) includes a 3×3 Laplacian, a
3×5 ridge detector, and a 4×5 emboss filter. The transform groups rows
with the same relative tap positions and proportional coefficients.
Each group reuses its own vertical columns across outputs, then the
loop adds the horizontal group results in wrapping lane arithmetic.
Each input row has its own bounds and overlap check because the rows
can begin and end at different taps.

The corpus includes direct and handwritten rolling SIMD implementations.
The scalar oracle checks all three builds against unaligned, aliased, and
overlapping rows and verifies the memory written before a trap. Throughput
counts one row of input. Each runtime measures both comparison orders.

The M4 Max capture used AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0,
and Wago `227dfd64`. These are the medians at 1 MiB per input row.
JavaScript comparisons against handwritten SIMD ran in separate pairs.
[Raw samples and Wasm modules](results/grouped-arm64-samples.tar.gz).

| Runtime | Filter | Optimized MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | Laplacian | 24,012 | 1.37× | 1.06× |
| V8 | Ridge | 13,377 | 1.39× | 1.07× |
| V8 | Emboss | 15,059 | 2.29× | 1.00× |
| JavaScriptCore | Laplacian | 27,253 | 1.45× | 1.08× |
| JavaScriptCore | Ridge | 13,351 | 1.27× | 0.95× |
| JavaScriptCore | Emboss | 13,750 | 2.05× | 0.95× |
| Wago | Laplacian | 18,043 | 1.56× | 1.34× |
| Wago | Ridge | 12,892 | 1.94× | 1.19× |
| Wago | Emboss | 13,248 | 2.88× | 1.30× |

The Ryzen 5950X capture used the same compiler and runtimes and ran on
logical CPU 2. At 1 MiB per row, V8 and Wago gained the most on
emboss. JavaScriptCore's ridge result was **0.72× stock SIMD** with
grouped scheduling. [Ryzen raw samples and modules](results/grouped-x64-samples.tar.gz).

| Runtime | Filter | Optimized MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | Laplacian | 17,734 | 1.15× | 1.02× |
| V8 | Ridge | 11,149 | 1.33× | 1.15× |
| V8 | Emboss | 11,459 | 1.87× | 1.14× |
| JavaScriptCore | Laplacian | 13,435 | 0.98× | 1.11× |
| JavaScriptCore | Ridge | 6,322 | 0.72× | 0.88× |
| JavaScriptCore | Emboss | 6,239 | 1.01× | 0.84× |
| Wago | Laplacian | 13,938 | 1.46× | 1.45× |
| Wago | Ridge | 8,451 | 1.42× | 1.17× |
| Wago | Emboss | 8,395 | 2.04× | 1.30× |

```sh
arch=x64
out=build/grouped-box-sums/$arch
atock -t build -- npm run build:transform
AS_SIMD_NATIVE_GROUPED_BOX=1 atock -t build -- sh corpora/box-sums/run.sh build-grouped "$arch"
atock -t bench -d 'as-simd: sparse integer stencils' -- sh corpora/box-sums/run.sh measure-grouped "$arch"
node corpora/box-sums/report.mjs "$out/results" "$out" 0 grouped
```

Grouped scheduling defaults off on AMD64 JavaScriptCore. Set
`AS_SIMD_NATIVE_GROUPED_BOX=1` to reproduce the grouped capture there or
`AS_SIMD_NATIVE_GROUPED_BOX=0` to disable the rewrite on any profile.

### Packed-word lowering without Wasm SIMD

The [portable fixtures](grouped-portable.ts) express the same stencils
with ordinary AssemblyScript SIMD operations. With Wasm SIMD disabled,
the transform keeps each group's columns in `u64` values. It assembles
cross-word tap windows with shifts and ORs, then applies modular lane
arithmetic. Each input row keeps its own span guard. The generic
polyfill handles the tail, unsafe overlap, and potentially trapping
spans.

At 1 MiB per row on the M4 Max, packed-word lowering ran **81–138×**
faster than the plain polyfill. It reached **25–38% of stock SIMD
throughput**. The rates below come from the polyfill pairs.
[Raw samples and Wasm modules](results/grouped-portable-arm64-samples.tar.gz).

| Runtime | Laplacian MiB/s | Ridge MiB/s | Emboss MiB/s | Speedup over polyfill |
| --- | ---: | ---: | ---: | ---: |
| V8 | 5,200 | 2,468 | 2,383 | 90.97–138.22× |
| JavaScriptCore | 5,429 | 2,477 | 2,423 | 81.23–121.27× |
| Wago | 3,540 | 1,841 | 1,716 | 80.76–126.26× |

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/portable.sh build "$arch" portable-grouped
atock -t test -- sh corpora/box-sums/portable.sh verify "$arch" portable-grouped
atock -t bench -d 'as-simd: packed sparse integer stencils' -- sh corpora/box-sums/portable.sh measure "$arch" portable-grouped
sh corpora/box-sums/portable.sh report "$arch" portable-grouped
```

The report compares against stock SIMD, native as-simd, the plain
polyfill, and the scalar optimizer with the grouped rewrite disabled.
Set `AS_SIMD_WORD_GROUPED_BOX=0` to disable this rewrite independently.

## Box sums across wider halos

The scheduler carries horizontal partial sums across vector boundaries through 17 taps and a 64-byte halo. It combines complete vectors directly when a partial sum starts on a vector boundary. Otherwise it shuffles the two vectors that contain the partial sum. The span guard checks the full halo, aliasing, and pointer wraparound before reordering loads. The original loop still handles short, overlapping, and potentially trapping spans.

[The wide corpus](wide.ts) covers 4×17 byte and word sums and a 4×13 halfword sum. Its handwritten comparison uses a rolling SIMD prefix sum. The scalar oracle checks wrapping, partial writes before a trap, exact aliasing, forward overlap, and the first and final tile. The throughput runs place 64 bytes after every input row to exercise the disjoint fast path.

The tables use the automatic schedule at 1 MiB per input row. MiB/s count one row of input. The ratios are medians of paired samples across both process orders. The JavaScript stock and handwritten comparisons come from separate pairs.

| Host | Runtime | Window | Optimized MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 4×17 bytes | 17,884 | 8.05× | 4.20× |
| M4 Max | V8 | 4×13 halfwords | 17,831 | 6.20× | 4.28× |
| M4 Max | V8 | 4×17 words | 19,711 | 8.73× | 4.73× |
| M4 Max | JavaScriptCore | 4×17 bytes | 17,969 | 7.96× | 4.15× |
| M4 Max | JavaScriptCore | 4×13 halfwords | 17,694 | 6.14× | 4.17× |
| M4 Max | JavaScriptCore | 4×17 words | 18,621 | 8.27× | 4.80× |
| M4 Max | Wago | 4×17 bytes | 14,088 | 13.13× | 4.13× |
| M4 Max | Wago | 4×13 halfwords | 14,271 | 10.15× | 4.02× |
| M4 Max | Wago | 4×17 words | 15,069 | 13.60× | 3.97× |
| Ryzen 5950X | V8 | 4×17 bytes | 13,130 | 9.37× | 2.29× |
| Ryzen 5950X | V8 | 4×13 halfwords | 13,106 | 7.00× | 2.26× |
| Ryzen 5950X | V8 | 4×17 words | 12,179 | 8.45× | 2.16× |
| Ryzen 5950X | JavaScriptCore | 4×17 bytes | 6,913 | 4.79× | 1.69× |
| Ryzen 5950X | JavaScriptCore | 4×13 halfwords | 9,095 | 4.81× | 1.78× |
| Ryzen 5950X | JavaScriptCore | 4×17 words | 11,555 | 7.92× | 1.83× |
| Ryzen 5950X | Wago | 4×17 bytes | 4,777 | 4.10× | 1.38× |
| Ryzen 5950X | Wago | 4×13 halfwords | 5,434 | 3.91× | 1.61× |
| Ryzen 5950X | Wago | 4×17 words | 4,871 | 4.22× | 1.35× |

Both captures include per-kernel reports, 64 KiB and 1 MiB inputs, and all compared schedules. Ryzen used logical CPU 2. [M4 Max raw samples](results/wide-arm64-samples.tar.gz), [Ryzen raw samples](results/wide-x64-samples.tar.gz).

At `c960270b`, all 24 applications passed the [reference oracle](../cohort) on both architectures. All 18 deployment groups matched the previous archived modules and inputs. The full transform suite also passed.

Use AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0, and pinned Wago `227dfd64`. Run the same commands on each host with its target architecture. The report verifies that the raw timings match the measured input and module hashes.

```sh
arch=arm64
out=build/wide-box-sums/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/run.sh build-wide "$arch"
atock -t bench -d 'as-simd: wide box sums' -- sh corpora/box-sums/run.sh measure-wide "$arch"
node corpora/box-sums/report.mjs "$out/results" "$out" 0 wide
```

## Weighted edge filters

The same scheduler handles rectangular filters with a constant weight
for each row. It moves the signed weights inside the shared vertical
sum, so each input column is loaded and weighted once as the window
advances. The matcher accepts wrapping lane adds, subtracts, constant
multiplications, and left shifts. It requires the weight to be identical
across every tap of a row. An optional output bias or right shift stays
after the full sum.

The [weighted corpus](weighted.ts) contains a 4×9 halfword edge filter
with weights `[1, 1, -1, -1]`, a weighted 4×9 halfword edge filter with
`[1, 2, -2, -1]`, and a 4×5 word filter with `[3, 1, -2, -2]`. The
handwritten baseline rolls a SIMD prefix sum. The scalar oracle checks
lane wrapping, unaligned rows, exact aliases, forward overlaps, tails,
and partial writes when an access traps.

On Ryzen 5950X at 1 MiB per row, the transformed Wasm uses four new
vector loads per output vector after seeding. The stock 4×9 filters
load 36 vectors per output vector. The 4×5 word loop also reduces
multiplications by three from five per output vector to one.

| Runtime | Filter | Optimized MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | 4×9 halfwords | 13,074 | 4.67× | 2.28× |
| V8 | Weighted 4×9 halfwords | 13,027 | 4.89× | 2.25× |
| V8 | Weighted 4×5 words | 13,243 | 3.36× | 2.24× |
| JavaScriptCore | 4×9 halfwords | 10,886 | 3.82× | 2.28× |
| JavaScriptCore | Weighted 4×9 halfwords | 10,097 | 3.68× | 2.05× |
| JavaScriptCore | Weighted 4×5 words | 11,865 | 2.42× | 1.92× |
| Wago | 4×9 halfwords | 4,943 | 2.36× | 1.42× |
| Wago | Weighted 4×9 halfwords | 4,825 | 2.56× | 1.46× |
| Wago | Weighted 4×5 words | 4,994 | 1.79× | 1.45× |

The AMD64 run used logical CPU 2, AssemblyScript 0.28.21, Node 26.4.0,
Bun 1.4.0, and Wago `227dfd64`. Throughput counts one row of input.
The JavaScript comparisons use separate pairs for stock and handwritten
SIMD. The archive contains both process orders, both input sizes,
module hashes, and the measured Wasm. [Raw timings and full report](results/weighted-x64-samples.tar.gz).

The ARM64 and AMD64 weighted builds passed the scalar oracle. All 24
application exports passed across both targets and every engine.
Their complete Wasm modules and the unweighted wide box-sum modules
matched the previous revision byte for byte.

```sh
arch=x64
out=build/weighted-box-sums/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/run.sh build-weighted "$arch"
atock -t bench -d 'as-simd: weighted edge filters' -- sh corpora/box-sums/run.sh measure-weighted "$arch"
node corpora/box-sums/report.mjs "$out/results" "$out" 0 weighted
```

## Separable smoothing and gradient filters

The transform also accepts sparse or weighted horizontal taps when the
matrix factors into a vertical row scale and one shared horizontal
kernel. It verifies every coefficient modulo the lane width. The fast
loop computes each weighted vertical column once, carries the lookahead
columns into the next tile, and scales equal horizontal taps together.
The span checks cover the full row footprint. Potentially trapping and
overlapping cases retain the ordered loop.

[The separable corpus](separable.ts) includes a 4×5 halfword smoother
with a rounded output, a 4×5 sparse halfword gradient, and a 4×5 word
tent filter. Its handwritten baseline keeps one weighted input column
live across iterations. The oracle checks the full memory result on
unaligned, aliased, overlapping, and trapping inputs. It also rejects
a nonseparable coefficient matrix and checks modular factorization.
Set `AS_SIMD_NATIVE_SEPARABLE_BOX=0` to isolate this transformation.

At 1 MiB per input row on the Ryzen 5950X, all nine comparisons
reached 1.5× stock SIMD. After seeding, the x64 V8 loops issue
four new vector loads per output vector. The original smoothing and
tent loops issue 20.

| Runtime | Filter | Optimized MiB/s | vs. stock SIMD | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: |
| V8 | Halfword smoother | 10,711 | 3.11× | 1.57× |
| V8 | Halfword gradient | 12,732 | 2.47× | 1.03× |
| V8 | Word tent | 11,763 | 3.23× | 1.49× |
| JavaScriptCore | Halfword smoother | 6,741 | 1.51× | 0.97× |
| JavaScriptCore | Halfword gradient | 12,254 | 1.99× | 1.11× |
| JavaScriptCore | Word tent | 10,341 | 2.06× | 1.11× |
| Wago | Halfword smoother | 8,438 | 2.44× | 1.34× |
| Wago | Halfword gradient | 10,212 | 2.45× | 1.32× |
| Wago | Word tent | 9,181 | 3.20× | 1.47× |

The x64 JavaScriptCore profile picks a one-vector tile for dense
positive five-tap halfword kernels and a four-vector indexed tile
for their word counterparts. Its smoother reached 1.58× stock
SIMD at 64 KiB. The capture records both input sizes and module
orders, alongside the JavaScriptCore tile-width screen. It used
AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0, Wago `227dfd64`,
and logical CPU 2. [Ryzen capture and emitted Wasm](results/separable-x64-samples.tar.gz).

The ARM64 and AMD64 profiles passed the scalar filter oracle. The
existing 24-application modules and the previous weighted edge
modules matched the prior revision byte for byte on both targets.

```sh
arch=x64
out=build/separable-box-sums/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/run.sh build-separable "$arch"
atock -t bench -d 'as-simd: separable filters' -- sh corpora/box-sums/run.sh measure-separable "$arch"
node corpora/box-sums/report.mjs "$out/results" "$out" 0 separable
```

## SIMD-free separable filters

The portable matcher recognizes the same separable coefficient matrices
in [ordinary AssemblyScript SIMD loops](portable.ts). The generated
helper computes each weighted row reduction in 64-bit words. It carries
the columns needed by the next tile and assembles shifted horizontal
taps with two neighboring words. Taps with equal weight share the
scaling operation. The halfword smoother adds its rounding bias and
shifts only after the full sum, preserving wrapping at the lane width.

The checked helper only advances through in-bounds spans without
forward interference. At least one original iteration stays at the
end to publish the usual fallback scratch state. Short buffers,
unsafe overlaps and trapping input spans take the original loop.
Set `AS_SIMD_WORD_BOX_SUM=0` to isolate the packed filter schedule.

In the x64 V8 profile the fast loop advances two output vectors using
16 new 64-bit input loads and four 64-bit stores. Each completed vertical
column is reused across horizontal taps. The test corpus ran through all
five profiles on both architecture targets. The separate 24-program
application corpus passed its output checks, and all six SIMD-free
deployment modules were byte-identical to the previous revision.

At 1 MiB on Ryzen, the packed schedule reached 115–363× the prior
SIMD-free transform and 19–43% of stock SIMD. Reported MiB/s count one
input row. For JavaScript runtimes, the packed rate in the table comes
from its pair against the prior transform. Stock SIMD, optimized
native SIMD, and the direct polyfill each ran in separate pairs.
Wago ran all five profiles together.

| Runtime | Filter | Stock SIMD MiB/s | Native as-simd MiB/s | Packed SWAR MiB/s | vs. prior SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Halfword smoother | 3,499 | 10,197 | 1,198 | 272.51× |
| V8 | Halfword gradient | 5,671 | 12,496 | 2,002 | 255.30× |
| V8 | Word tent | 3,979 | 11,957 | 1,601 | 362.77× |
| JavaScriptCore | Halfword smoother | 4,262 | 6,154 | 790 | 115.03× |
| JavaScriptCore | Halfword gradient | 5,749 | 10,992 | 1,189 | 141.79× |
| JavaScriptCore | Word tent | 4,660 | 9,532 | 931 | 162.14× |
| Wago | Halfword smoother | 3,123 | 5,419 | 961 | 243.45× |
| Wago | Halfword gradient | 3,295 | 4,982 | 1,311 | 216.23× |
| Wago | Word tent | 2,916 | 5,128 | 863 | 212.04× |

The Ryzen 5950X capture used logical CPU 2, AssemblyScript 0.28.21,
Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`. The archive includes the
five-profile report, emitted Wasm, input hash, and both module orders
at 64 KiB and 1 MiB. Regenerate the input with
`node corpora/float-formats/input.mjs build/portable-box-sums/x64/input.bin fp8-convert`.
[Raw AMD64 samples and full report](results/portable-x64-samples.tar.gz).

```sh
arch=x64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/box-sums/portable.sh build "$arch"
atock -t test -- sh corpora/box-sums/portable.sh verify "$arch"
atock -t bench -d 'as-simd: SIMD-free separable filters' -- sh corpora/box-sums/portable.sh measure "$arch"
sh corpora/box-sums/portable.sh report "$arch"
```
