# Wrapping integer affine chains

The same AssemblyScript kernels build as stock Wasm SIMD, as SIMD with the
transform, and as a SIMD-free SWAR module. The four kernels advance independent
64-bit PCG and 32-bit LCG states, compose 16-bit encoder phase calibration, and
invert and rebase 8-bit channel phases. The two RNG kernels measure state
advancement only. Handwritten controls use the independently composed modular
coefficients, and the verifier checks every profile against the original
sequence of steps with a BigInt oracle.

The native transform consumes integer SIMD expressions, including lane-specific
constants. The SWAR matcher handles literal splats. Each operates modulo the
lane width and stops at saturation, narrowing, dynamic coefficients, and other
operation boundaries. On ARM64, AMD64, and builds without a target hint the
transform uses this rule at `-O3`. Set `AS_SIMD_INTEGER_AFFINE=0` to disable it.

```sh
arch=arm64  # or x64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-affine/run.sh build "$arch"
atock -t test -- sh corpora/integer-affine/run.sh verify-default "$arch"
atock -t bench -d "as-simd: wrapping integer affine chains" -e 5m -- \
  sh corpora/integer-affine/run.sh measure "$arch"
node corpora/integer-affine/report.mjs "build/integer-affine/$arch/results"
```

The build requires Node, AssemblyScript, `wasm-tools`, Go and the pinned Wago
checkout named in the script. Measurement uses Node for V8, Bun for JSC and the
pinned Wago driver. The report combines forward and reverse runs and gives the
median paired speedup and median throughput in MiB/s. The build verifies
SIMD-free binaries and compares all profiles on regular, overlapping, unaligned
and trapping inputs before timing.

The script holds the separately measured qword scheduling pass off throughout
the affine sweep. The [combined PCG result](../qword-products/README.md) includes
both passes under the V8 and JavaScriptCore target profiles.

## Measurements

Speedups over stock AssemblyScript SIMD for 1 MiB buffers are shown below.
Each case uses nine samples in each run order and reports the median of the
paired ratios.

| Host | Engine | PCG advance | 32-bit LCG advance | Encoder phase | Channel phase |
|---|---|---:|---:|---:|---:|
| Apple M4 Max | V8 | 3.73× | 3.62× | 2.05× | 1.24× |
| Apple M4 Max | JSC | 2.70× | 1.89× | 1.41× | 1.00× |
| Apple M4 Max | Wago | 2.71× | 1.84× | 1.76× | 1.40× |
| Ryzen 9 5950X | V8 | 5.15× | 5.80× | 4.32× | 2.41× |
| Ryzen 9 5950X | JSC | 2.63× | 1.55× | 1.57× | 1.05× |
| Ryzen 9 5950X | Wago | 1.88× | 1.43× | 1.34× | 1.26× |

At 1 MiB, 20 of 24 measurements reached 1.30× stock SIMD, 16 reached 1.50×,
and 21 met or exceeded the handwritten SIMD control.

[Apple throughput and all controls](results/arm64.md) ·
[Ryzen throughput and all controls](results/x64.md)

The strongest SIMD-free result versus stock SIMD was Ryzen JSC's 64-bit PCG
advance at 4.68× and 19,184 MiB/s. The 16-bit encoder phase was 5.25–7.88×
faster with the affine rule than the existing SWAR optimizer at 1 MiB, with
native SIMD still ahead on both hosts. The automatic native path ranged from
0.93× to 1.60× the handwritten SIMD controls at 1 MiB.

[Apple raw samples](results/arm64-samples.tar.gz) ·
[Apple build hashes and runtime versions](results/arm64-measurement.json) ·
[Ryzen raw samples](results/x64-samples.tar.gz) ·
[Ryzen build hashes and runtime versions](results/x64-measurement.json)

The Apple shell exited with a parsing error after the measurements when the
script changed during the run. All 60 result files passed checks for build and
input hashes, profiles, sizes, run order and sample counts.

## Existing application cohort

The existing 24-application cohort can also be rebuilt with the rule enabled
and disabled. The identity receipts record the module hashes for all nine
profiles on each architecture.

```sh
for affine in 0 1; do
  atock -t build -- env AS_SIMD_INTEGER_AFFINE="$affine" AS_SIMD_COHORT_SWAR=1 \
    AS_SIMD_COHORT_DIR="build/affine-cohort-$arch-$affine" \
    node corpora/cohort/build.mjs "$arch"
done
node corpora/cohort/compare-builds.mjs "build/affine-cohort-$arch-0" "build/affine-cohort-$arch-1"
```
