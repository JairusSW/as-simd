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
operation boundaries. The feature is experimental and uses
`AS_SIMD_INTEGER_AFFINE=1` in the benchmark builds.

```sh
arch=arm64  # or x64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/integer-affine/run.sh build "$arch"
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
