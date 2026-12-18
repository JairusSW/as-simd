# Fixed-point FIR filters

The transform groups repeated and opposite weights before multiplying.
For example, two terms with coefficient `c` become `c * (a + b)`,
while opposite coefficients become `c * (a - b)`. The rewrite
preserves modular lane arithmetic and leaves the final Q15 rounding
shift after the complete sum. It groups independent reads, so
expressions that call functions or write memory stay in their original
evaluation order.

The rolling schedules also retain overlapping loads between output
groups. In the streaming loop, this reduces the seven-tap and
eight-tap mono PCM filters to four new narrow loads per output vector.
The interleaved four-channel filter uses one new vector load per
output vector. The rolling loop checks both spans and whether an
overlapping write could affect a later read. The original loop
handles unsafe overlap, short spans, potential traps, and the tail.

The handwritten baseline also groups coefficients and keeps overlapping
taps live. The scalar tests cover full-range integer input, Q15
rounding, aliasing, tails, and writes preceding traps. A separate test
checks the order of imported calls around a trapping load.

The rolling-schedule capture used four-vector groups for ARM64 V8 and Wago,
and two-vector groups for ARM64 JavaScriptCore and the three AMD64 runtimes.
Both hosts used AssemblyScript 0.28.20, Node 26.4.0, Bun 1.4.0, and Wago
`227dfd64`. The Ryzen measurements ran on logical CPU 2. At 1 MiB,
the geometric means across the three filters were:

| Host and runtime | Aligned MiB/s | vs. stock | vs. handwritten | Unaligned MiB/s | vs. stock | vs. handwritten |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| M4 Max V8 | 25,881 | 2.28× | 1.62× | 23,762 | 2.18× | 1.52× |
| M4 Max JavaScriptCore | 22,420 | 1.51× | 1.17× | 23,127 | 1.55× | 1.16× |
| M4 Max Wago | 16,198 | 2.06× | 1.47× | 16,261 | 2.07× | 1.46× |
| Ryzen 5950X V8 | 19,966 | 3.79× | 2.13× | 17,197 | 3.24× | 1.96× |
| Ryzen 5950X JavaScriptCore | 17,629 | 1.71× | 1.26× | 15,927 | 1.63× | 1.23× |
| Ryzen 5950X Wago | 9,796 | 1.93× | 1.20× | 9,076 | 1.93× | 1.19× |

V8 and JavaScriptCore pair stock and handwritten SIMD separately.
On Ryzen V8 the aligned 64 KiB interleaved filter reached 37,535 MiB/s,
or 5.56× stock. The lowest selected ratio was 1.39× stock on the M4
JavaScriptCore smoothing filter, which reached 0.98× handwritten in
some cases. [Per-kernel rates, hashes, and raw samples](results).

```sh
arch=arm64
out=build/integer-fir/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: integer FIR comparisons' -e 3m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" sh corpora/integer-fir/run.sh measure "$1"
  done
' sh "$arch" "$out"
node corpora/integer-fir/report.mjs "$out/phase-0" "$out"
node corpora/integer-fir/report.mjs "$out/phase-1" "$out" 1
```

Choose `arch=x64` on AMD64. The benchmark reports output MiB/s
for 64 KiB and 1 MiB output spans.
`AS_SIMD_FACTOR_WEIGHTED_SUMS=0` disables coefficient grouping.
`AS_SIMD_ROLLING_FIR=2` or `4` enables rolling loads across two or
four output vectors per group. Use `0` to disable rolling loads.

## Paired halfword dots

The opt-in dot schedules pair adjacent signed 16-bit taps in
`i32x4.dot_i16x8_s`, carry overlapping sample tiles across groups, and
accumulate in 32-bit lanes. The `zip2` and `zip4` layouts interleave the
samples before each dot. The `split2` and `split4` layouts compute even
and odd outputs separately and interleave the finished outputs. Each
layout passes the scalar oracle, including the aliasing and trapping
cases. The interleaved four-channel FIR uses the rolling schedule.
Wago `227dfd64` lowers the Wasm dot to `VPMADDWD` on AMD64. Its ARM64
backend uses `SMULL`, `SMULL2`, and `ADDP` for the same dot.

The table shows 1 MiB output spans on the Ryzen 5950X, across two
buffer placements. Rates are median output MiB/s from the comparison with
the rolling as-simd control. The stock and handwritten columns come
from separate paired comparisons.

| Runtime | Kernel | Schedule | MiB/s | vs. stock | vs. rolling | vs. handwritten |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| Wago | Smoothing | split4 | 11,535–13,179 | 2.94–3.30× | 1.88–1.99× | 2.05–2.19× |
| Wago | Slope | split4 | 16,581–18,746 | 4.46–4.97× | 2.64–2.74× | 2.73–2.96× |
| V8 | Slope | split4 | 18,209–21,698 | 4.12–4.69× | 1.38–1.42× | 2.35–2.61× |
| JavaScriptCore | Slope | zip2 | 18,848–20,768 | 2.41–2.45× | 1.47–1.49× | 1.62–1.75× |

Ryzen V8's `split4` smoothing rate was 0.54–0.60× the rolling
control. On the M4 Max, the largest dot improvement over the rolling
control at 1 MiB was 1.05× for Wago's slope kernel. The AMD64 profiles
select the winning dot schedules for dense eight-tap antisymmetric filters,
and the Wago profile also selects `split4` for rounded seven-tap symmetric
filters. ARM64 keeps the rolling schedules. Set `AS_SIMD_FIR_DOT=0`
to disable the dot schedules, or select one of the four layouts explicitly.

The [capture](results/halfword-dot-schedules.tar.gz) contains both sizes,
both placements, the exact WebAssembly modules, raw samples, reports,
input bytes, hashes, and revisions. To regenerate the reports from the
capture:

```sh
out=build/integer-fir-dot-replay
mkdir -p "$out"
tar -C "$out" -xzf corpora/integer-fir/results/halfword-dot-schedules.tar.gz
(cd "$out" && shasum -a 256 -c SHA256SUMS)
cp "$out/arm64/input.bin" "$out/x64/input.bin"
for arch in arm64 x64; do
  for phase in 0 1; do
    AS_SIMD_FIR_DOT_CAPTURE=1 node corpora/integer-fir/report.mjs \
      "$out/$arch/phase-$phase" "$out/$arch" "$phase"
  done
done
```

To rebuild and measure, use the commands above with
`AS_SIMD_FIR_DOT_CAPTURE=1` exported and set `out=build/integer-fir-dot/$arch`.
The capture build checks all four dot schedules against the scalar oracle.
The verification command compares each default kernel with its selected
capture and checks the default module against the same oracle.

## Sparse and dilated filters

Rolling loads can share a bounded interval even when the filter skips
some tap positions. The transform groups loads with the same stride
phase and widening operation. It splits long gaps into separate
intervals and requires at least three fewer loads per output within a
14-vector storage budget. Bounds and overlap safety are checked
before preloading any interval.

The corpus covers a fixed-point PCM echo and a dilated convolution on
four interleaved integer channels. The optimized loop needs one
fresh input vector per output vector after seeding. The table covers
both kernels at 1 MiB output size. The prior comparison uses as-simd
with sparse rolling disabled.

| Host | Runtime | Group | Output MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 4 | 28,244–44,229 | 1.98–3.79× | 2.01–3.85× | 1.64–3.81× |
| M4 Max | JavaScriptCore | 2 | 23,412–32,961 | 1.13–1.30× | 1.14–1.30× | 1.08–1.36× |
| M4 Max | Wago | 4 | 23,833–27,662 | 2.26–2.68× | 2.27–2.66× | 1.83–2.58× |
| Ryzen 5950X | V8 | 2 | 23,120–28,667 | 3.15–3.82× | 1.17–1.23× | 2.84–3.85× |
| Ryzen 5950X | JavaScriptCore | 4 | 19,373–28,636 | 1.40–1.44× | 1.11–1.33× | 1.52–1.72× |
| Ryzen 5950X | Wago | 4 | 13,385–18,298 | 1.89–2.07× | 1.07–1.78× | 1.33–1.52× |

The AMD64 Wago two-output schedule reached 0.88× prior as-simd on
the 1 MiB dilated filter. The default sparse schedule uses four
outputs on AMD64 Wago and JavaScriptCore. The dense FIR presets keep
their existing widths. Set `AS_SIMD_SPARSE_FIR=0` to disable sparse rolling.
[M4 raw samples and modules](results/sparse-arm64-samples.tar.gz) ·
[Ryzen raw samples and modules](results/sparse-x64-samples.tar.gz).

```sh
export AS_SIMD_FIR_SPARSE_CAPTURE=1
arch=arm64
out=build/integer-fir-sparse/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: sparse FIR reuse' -- sh corpora/integer-fir/run.sh measure "$arch"
node corpora/integer-fir/report.mjs "$out/results" "$out"
```

## Portable default for dense and sparse filters

A build with no engine setting uses the two-output rolling schedule
for eligible dense and sparse FIRs. It uses standard Wasm SIMD and
preserves the original loop for unsafe overlap and potentially trapping
spans. The same module ran on M4 Max and Ryzen 5950X.

The table shows the range across all five filters at 1 MiB per output
span. Output rates come from the stock SIMD pairs. The prior column
uses an ordinary as-simd build with rolling disabled.

| Host | Runtime | Output MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 16,375–47,420 | 1.23–3.87× | 1.23–3.84× | 0.76–3.81× |
| M4 Max | JavaScriptCore | 12,345–36,083 | 1.14–1.30× | 1.14–1.30× | 0.79–1.36× |
| M4 Max | Wago | 10,329–25,890 | 1.56–2.48× | 1.57–2.46× | 1.00–2.43× |
| Ryzen 5950X | V8 | 8,807–28,795 | 1.16–3.80× | 1.16–3.79× | 0.65–3.83× |
| Ryzen 5950X | JavaScriptCore | 10,541–27,987 | 1.24–1.71× | 1.26–1.39× | 0.89–1.54× |
| Ryzen 5950X | Wago | 6,024–16,506 | 1.53–2.09× | 1.54–2.08× | 1.01–1.33× |

Four-output groups improved several interleaved cases, while the
Ryzen JavaScriptCore 64 KiB smoothing filter reached 0.97× stock SIMD
at that width. The two-output schedule stayed above stock SIMD in all
60 kernel, workload-size, host, and runtime combinations. Existing
engine-specific builds retain their selected schedules.

[M4 raw samples and modules](results/portable-fir-arm64-samples.tar.gz) ·
[Ryzen raw samples and modules](results/portable-fir-x64-samples.tar.gz).

```sh
export AS_SIMD_FIR_PORTABLE_CAPTURE=1
arch=arm64
out=build/integer-fir-portable/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: portable FIR' -- sh corpora/integer-fir/run.sh measure "$arch"
node corpora/integer-fir/report.mjs "$out/results" "$out"
```

## In-place rolling filters

The fast path checks that earlier stores end at or before the first tap
of each later iteration. The last iteration gives the tightest bound
when output advances at least as fast as input. For the common case
where both advance 16 bytes and the first tap is at offset zero,
the overlap check uses a direct pointer comparison. Exact in-place
operation can use the same rolling loop as disjoint buffers.

The capture compares an interleaved FIR and a dilated channel filter
using the portable two-output schedule. The prior as-simd comparison
uses the same rolling schedule with the previous disjoint-only guard.
Both hosts ran identical Wasm. The ranges cover both filters at 1 MiB.

| Host | Runtime | In-place output MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 16,117–46,377 | 1.25–3.84× | 1.26–1.51× | 0.76–3.78× |
| M4 Max | JavaScriptCore | 33,455–35,477 | 1.14–1.23× | 1.14–1.23× | 1.23–1.35× |
| M4 Max | Wago | 16,763–25,488 | 1.64–2.48× | 1.68–2.43× | 1.01–2.42× |
| Ryzen 5950X | V8 | 7,872–24,494 | 1.13–3.31× | 1.16–1.24× | 0.66–3.34× |
| Ryzen 5950X | JavaScriptCore | 22,478–24,289 | 1.26–1.57× | 1.42–1.49× | 1.13–1.44× |
| Ryzen 5950X | Wago | 16,038–16,430 | 1.67–1.72× | 1.63–1.75× | 1.03–1.30× |

Across 64 KiB and 1 MiB, disjoint output reached 0.97–1.03× the
prior as-simd schedule. The direct pointer check recovered Ryzen
Wago throughput after an earlier guard based on end addresses ran
at 0.88× on disjoint 1 MiB dilated convolution. Set
`AS_SIMD_FIR_FORWARD_OVERLAP=0` to restore the disjoint-only guard.
[M4 samples and modules](results/fir-in-place-arm64-samples.tar.gz) ·
[Ryzen samples and modules](results/fir-in-place-x64-samples.tar.gz).

```sh
export AS_SIMD_FIR_IN_PLACE_CAPTURE=1
arch=arm64
out=build/integer-fir-in-place/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: in-place and disjoint FIR' -- sh -ec '
  AS_SIMD_OUTPUT_ALIAS=first-input AS_SIMD_PAIRED_RESULTS="$2/alias" sh corpora/integer-fir/run.sh measure "$1"
  AS_SIMD_PAIRED_RESULTS="$2/disjoint" sh corpora/integer-fir/run.sh measure "$1"
' sh "$arch" "$out"
AS_SIMD_OUTPUT_ALIAS=first-input node corpora/integer-fir/report.mjs "$out/alias" "$out"
node corpora/integer-fir/report.mjs "$out/disjoint" "$out"
```

## Per-lane coefficients in portable rolling filters

When an integer FIR loop repeats a vector coefficient or its negative,
as-simd groups the corresponding tap values before multiplying. The
portable default applies this to coefficients that vary across lanes.
It can expose loop-invariant coefficients kept in locals in filters
with at least four full-width input loads. Factoring uses the
vectors already loaded by the guarded rolling loop and preserves
the bounds and alias checks and the original fallback loop.

The same Wasm ran on both hosts. These are median paired results for
the interleaved four-channel FIR with a 1 MiB output span. Prior
as-simd uses the two-output rolling loop with coefficient grouping
disabled. Throughput comes from the stock SIMD pairs.

| Host | Runtime | Output MiB/s | vs. stock SIMD | vs. prior as-simd | vs. handwritten SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 48,302 | 3.67× | 2.97× | 2.25× |
| M4 Max | JavaScriptCore | 47,466 | 1.59× | 1.29× | 1.57× |
| M4 Max | Wago | 30,208 | 2.94× | 1.78× | 1.78× |
| Ryzen 5950X | V8 | 34,789 | 4.67× | 4.14× | 2.81× |
| Ryzen 5950X | JavaScriptCore | 31,354 | 1.59× | 1.25× | 1.49× |
| Ryzen 5950X | Wago | 23,817 | 2.43× | 1.31× | 1.46× |

At 64 KiB, the largest gain over prior as-simd was 4.97× on
Ryzen V8. The other four filter bodies were identical in the portable
control and optimized builds. An experiment grouping uniform
coefficients as well reduced throughput by up to 7% on two M4 V8
filters, so the portable default is limited to per-lane coefficients.
Existing engine-specific profiles retain their schedules. Set
`AS_SIMD_FIR_ROLLING_WEIGHTS=0` to disable grouping in the rolling
loop or `AS_SIMD_FIR_ROLLING_WEIGHTS=all` to include uniform
coefficients. `AS_SIMD_FACTOR_WEIGHTED_SUMS=0` also disables the pass.

[M4 samples and modules](results/fir-weights-arm64-samples.tar.gz) ·
[Ryzen samples and modules](results/fir-weights-x64-samples.tar.gz).

```sh
export AS_SIMD_FIR_WEIGHTS_CAPTURE=1
arch=arm64
out=build/integer-fir-weights/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-fir/run.sh build "$arch"
atock -t test -- sh corpora/integer-fir/run.sh verify "$arch"
atock -t bench -d 'as-simd: portable FIR weights' -- sh corpora/integer-fir/run.sh measure "$arch"
node corpora/integer-fir/report.mjs "$out/results" "$out"
```
