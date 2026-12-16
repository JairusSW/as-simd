# Per-lane integer interval fusion

The x64 JavaScriptCore and Wago speed profiles combine two comparisons
of the same integer into an interval test. The Wago default applies
integer interval fusion to vectors and scalar `i64` values. Set
`AS_SIMD_LANE_INTERVALS=1` for the full pass on any profile or
`AS_SIMD_LANE_INTERVALS=0` to disable it. The rule supports signed and unsigned
bounds, separate endpoints per lane, and windows that wrap through
zero. It compares a biased input against one cutoff when the accepted
values form a single interval in modular order. It preserves separate
comparisons when the accepted values require multiple intervals.

For masks widened from the low or high half of a vector, the rule
can fuse the comparisons before widening the mask. This also applies
when the integer comparison pass has already removed a floating-point
conversion. The scalar rule can handle 32-bit and 64-bit integers in
SIMD-enabled builds and in builds without Wasm SIMD.

The corpus includes a signed channel window, a wrapped packet sequence
window, position bins originally expressed as floating-point bounds, a
64-bit SIMD time window, and a scalar timestamp check alongside a
SIMD gain. The Wasm oracle covers 250 cases, including signed and
unsigned predicates on the same value, wrapping and empty intervals,
both high and low mask-widening instructions, and trapping loads.

## Measurements

The table reports the geometric mean across the five kernels at 1 MiB.
Each range covers an aligned run and a run shifted by one byte. Stock
SIMD and handwritten SIMD use AssemblyScript without the transform.
The matched control uses the transform with interval fusion disabled.

| Host | Runtime | vs. stock SIMD | vs. matched control | vs. handwritten |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.11–1.13× | 1.01–1.02× | 1.01–1.02× |
| M4 Max | JavaScriptCore | 1.08–1.14× | 1.02× | 1.05–1.10× |
| M4 Max | Wago | 1.35–1.36× | 1.13–1.14× | 1.27–1.30× |
| Ryzen 9 5950X | V8 | 1.18–1.19× | 1.09× | 1.17× |
| Ryzen 9 5950X | JavaScriptCore | 1.41–1.65× | 1.18–1.20× | 1.36–1.37× |
| Ryzen 9 5950X | Wago | 1.98–2.19× | 1.35–1.38× | 1.65–2.14× |

At 64 KiB, V8's `positionBand` reached 1.74–1.75× stock SIMD,
1.49–1.57× control, and 1.19–1.20× handwritten SIMD. The aligned
stock and automatic modules ran at 24,252 and 42,291 MiB/s. The
automatic module removed the cached floating-point conversion and
combined the two comparisons before widening the mask.

Ryzen Wago reached 2.77× stock SIMD on the shifted 1 MiB
`channelWindow` run, rising from 9,052 to 25,427 MiB/s.
That was 1.53× the matched control and 2.58× handwritten SIMD.
At the same size, Ryzen JavaScriptCore's `positionBand` reached
1.68–2.15× stock SIMD and 1.53–1.59× the matched control.

On the 1 MiB mixed scalar/SIMD `timestampWindow`, V8 ran at
24,900 MiB/s with stock SIMD and 34,815 MiB/s with the automatic
transform in the aligned run. The timestamp check gained 10% over
control and 25% over the handwritten module. The scalar range test
and vector multiply can run independently before the blend. These
measurements compare whole kernels, so the handwritten comparison
also includes differences in loop unrolling.

The Ryzen capture uses function-local exposure from `c049bea3`.
The M4 Max capture uses the earlier module-wide exposure from
`4847c063`. V8's `channelWindow` lost about 19% against control
at 1 MiB on the M4 Max.

The 24-program correctness checks passed across all six tuned native
and SIMD-free profiles on both target architectures. Function-local
exposure reduced the Ryzen Wago cohort changes to four function bodies.
Each changed function fused a scalar `i32` range test in a loop
dispatch guard.
With all interval fusion enabled, the Wago cohort's geometric mean
was 0.997–0.999× its matched control at 1 MiB, while the shifted
64 KiB luma blend reached 0.965× in the paired comparison.
The selected Wago and JavaScriptCore defaults emit the exact timed
automatic binaries for the five interval kernels. All nine x64
cohort modules are byte-for-byte identical to their controls with
the selected defaults.
[Full Ryzen Wago cohort samples and manifest](results/x64-wago-cohort-samples.tar.gz).

[Aligned Mac](results/arm64-phase-0.md) ·
[Shifted Mac](results/arm64-phase-1.md) ·
[Aligned Ryzen](results/x64-phase-0.md) ·
[Shifted Ryzen](results/x64-phase-1.md) ·
[Raw captures and checksums](results).

## Reproduce

```sh
arch=arm64
out=build/lane-intervals/$arch
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/lane-intervals/check-rule.mjs
  sh corpora/div-compare/run.sh build "$1" lane-intervals
' sh "$arch"
atock -t bench -d 'as-simd: mixed and wrapping lane intervals' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" \
      sh corpora/div-compare/run.sh measure "$1" lane-intervals
  done
' sh "$arch" "$out"
sh corpora/div-compare/archive.sh "$arch" lane-intervals
```

Use `arch=x64` on AMD64. Phase 0 uses aligned buffers and phase 1
shifts them by one byte. The archive command replays the reports and
checks them against the captured input and Wasm hashes.

For builds from Apple Silicon targeting Linux x64, use the `modules`
action to compile the Wasm profiles and build the pinned Wago runner
with `GOOS=linux GOARCH=amd64` using
`corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go`.
Transfer the modules, input fixture, and runner to the AMD64 machine
before running `measure` there under `atock`.

For the wider Wago comparison, build the
[24-program cohort](../cohort/README.md) twice with
`AS_SIMD_LANE_INTERVALS=0` and `AS_SIMD_LANE_INTERVALS=1`. Use
the first `wago.wasm` as control. Name the second `intervals.wasm`
and add its hash to the control manifest under `intervals`. Run the
cohort measurement and report commands with
`AS_SIMD_COHORT_ALTERNATIVES=intervals`,
`AS_SIMD_COHORT_ROUND_BYTES=8388608`, and `AS_SIMD_COHORT_SWAR=0`
for each `AS_SIMD_BUFFER_PHASE`. The archive includes the fixture
and module digests, both execution orders, and the replayed reports.
