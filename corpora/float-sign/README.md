# Strict floating-point and polarity statistics

These kernels compute products and accumulate floating-point samples
in their original lane order. They also count raw sign bits, including
negative zero and negative NaNs. The corpus covers f32 and f64 energy,
f32 correlation, and f32 energy with polarity from a separate channel.

The transform issues four independent products before advancing the
original floating-point add chain. It collects sign counts in SIMD
lanes, in GP words, or alternates the two per vector. The GP schedule
packs two 32-bit counts into each 64-bit accumulator. It can read a
separate polarity channel directly into GP registers. All schedules
check both full input spans before reordering loads. The original loop
handles tails and potentially trapping inputs.

The checker compares the floating-point lanes and integer count with
an independent JavaScript oracle. It covers unaligned inputs, overlapping
output, group tails, signed zeros, infinities, NaNs, memory traps, and
values that expose reassociation of the floating-point sum.
The handwritten baseline stages products and accumulates sign counts
in SIMD. The matched control uses the same transform with this pass
disabled.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/float-sign/run.sh build "$arch"
atock -t bench -d 'as-simd: strict FP and polarity statistics' -e 4m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/float-sign/run.sh measure "$arch"
out="build/float-sign/$arch"
node corpora/float-sign/report.mjs "$out/results" "$out"
```

Set `AS_SIMD_FLOAT_SIGN` to `simd`, `gp`, or `mixed` to force a
schedule, or to `0` to disable the pass. The ARM64 V8 and JavaScriptCore
speed profiles use GP sign counts, and Wago uses SIMD. AMD64 retains
the prior transform schedule. Run `sh corpora/float-sign/run.sh
verify-profile "$arch"` to compare the selected Wasm byte for byte with
the paired benchmark builds.

For AMD64, cross-build the Wago
runner with `GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and transfer the
compiled Wasm, input fixture, runner, and measurement scripts. The
rates count one input plane's bytes.

| ARM64 runtime | Selected schedule | MiB/s at 1 MiB | vs stock SIMD | vs matched control | vs handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | GP sign counts | 24,919–26,497 | 1.12–1.21× | 1.09–1.12× | 1.01–1.05× |
| JavaScriptCore | GP sign counts | 22,277–24,925 | 1.15–1.19× | 1.14–1.20× | 1.00–1.06× |
| Wago | SIMD sign counts | 22,427–24,428 | 1.09–1.44× | 1.10–1.27× | 0.97–1.00× |

Speedups span 64 KiB and 1 MiB for all four kernels. Rates use the
stock SIMD comparison. On Ryzen, V8 and JavaScriptCore were generally
near the matched control. Wago reached 1.05–1.37× stock SIMD with the
SIMD schedule and 1.00–1.02× the matched control.
[M4 rates](results/arm64.md) · [M4 raw samples](results/arm64-samples.tar.gz) ·
[Ryzen rates](results/x64.md) · [Ryzen raw samples](results/x64-samples.tar.gz).

In V8 TurboFan on M4, `separatePolarity32` uses GP shifts and SIMD
multiplication and addition. The GP profile reduced static SIMD-to-GP
transfer sites from 40 to 8 across the complete export, including the
tail. [Native instruction counts](results/arm64-v8-instructions.json).

```sh
out=build/float-sign/arm64/v8
node corpora/alu-mix/native-instructions.mjs --register-transfers \
  "$out/control.wasm" "$out/simd.wasm" "$out/gp.wasm" "$out/mixed.wasm"
```

## GP count scheduling experiment

- `gp-popcnt` packs the four f32 sign bits from two 64-bit loads into
  distinct positions and counts them with one population count.
- `gp-extract` takes the two GP words from the loaded vector when the
  sign bits share an input with a product. An independent polarity
  stream still loads directly into integer registers.
- `gp8` stages eight products with two independent sign accumulators.
  The floating-point sum consumes those products in its original order.

The experiment compares each schedule directly with stock SIMD, the
matched transform control, the handwritten kernel, and both four-vector
transform schedules. Each capture includes both module orders and
64 KiB and 1 MiB streams at aligned and byte-shifted placements.

On M4 Max, these ranges compare with the existing GP schedule on the
JavaScript engines and the existing SIMD schedule on Wago. The popcount
column covers f32 because the f64 kernel uses the regular GP count.

| Runtime | Packed popcount | GP extraction | Eight-vector GP |
| --- | ---: | ---: | ---: |
| V8 | 0.95–0.96× | 0.97–1.01× | 0.98–1.01× |
| JavaScriptCore | 0.93–0.96× | 0.97–1.04× | 0.97–1.05× |
| Wago | 0.95–1.01× | 0.93–0.99× | 0.93–0.98× |

[M4 samples, module hashes, and throughput reports](results/schedules/c13b8ce4/arm64).
For this capture, the JavaScript runs used stock and both four-vector
schedules. Set `AS_SIMD_PAIRED_BASELINES="plain simd gp"` when replaying
these samples.

On Ryzen 9 5950X, packed popcount matched the existing transform within
1% in the geometric mean for each f32 kernel on all three runtimes. The
1 MiB geometric means for this profile were 22,077 MiB/s on V8, 22,322
on JavaScriptCore, and 19,263 on Wago across the four kernels. It uses
the ordinary GP count for f64.

Extracting GP words from loaded SIMD vectors slowed f32 correlation
by 15% on V8, 14% on JavaScriptCore, and 32% on Wago versus the existing
transform. The eight-vector GP group also lost 12% on JavaScriptCore
correlation. On Wago the strongest new stock comparison was the
separate-polarity eight-vector loop at 1.34×, which matched the existing
transform within 1%. All three schedules remain experimental.

[Ryzen samples, module hashes, and throughput reports](results/schedules/c13b8ce4/x64).
Both captures use the transform built at `c13b8ce4`, AssemblyScript
0.28.20, Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`. The Ryzen
capture uses the expanded baseline pairs from `77865dd6`.

```sh
arch=arm64
export AS_SIMD_FLOAT_SIGN_EXPERIMENT=1
atock -t build -- npm run build:transform
atock -t test -- sh corpora/float-sign/run.sh build "$arch"
atock -t bench -d 'as-simd: FP sign scheduling on both placements' -- \
  sh corpora/float-sign/run.sh measure-phases "$arch"
out="build/float-sign-experiment/$arch"
for phase in 0 1; do
  AS_SIMD_PAIRED_PHASE="$phase" node corpora/float-sign/report.mjs "$out/phase-$phase" "$out"
done
```
