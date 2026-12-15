# Exact reciprocals for floating-point SIMD

The transform replaces `f32x4.div` and `f64x2.div` by multiplication
when every constant divisor is a signed power of two with a finite
reciprocal representable in that lane type. This includes a vector
with different divisors per lane. Divisions by other values, zero,
infinity, and mutable operands keep the existing path.

For finite operands, the mathematical quotient equals the exact
product with that reciprocal. Both instructions round once at the
original lane width. The same sign rule applies to zero and infinity.
The Wasm arithmetic NaN rules apply to both instructions.
[WebAssembly Core Specification](https://www.w3.org/TR/wasm-core/#floating-point-operations).

The corpus compares stock AssemblyScript SIMD, the optimizer with
this pass off, and handwritten multiplication. The separate edge
fixtures check sign, subnormal and overflow boundaries, mutable
divisors, non-powers of two, overlapping spans, and partial writes
before a memory trap. NaN lanes are checked by classification.
Other result lanes are checked exactly, including signed zero.
Set `AS_SIMD_FLOAT_RECIPROCAL=0` to isolate the pass.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/float-reciprocal/run.sh build "$arch"
atock -t bench -d 'as-simd: exact vector reciprocals' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/float-reciprocal/run.sh measure "$arch"
node corpora/float-reciprocal/report.mjs "build/float-reciprocal/$arch/results"
```

For Ryzen, cross-build the x64 runner with `GOOS=linux GOARCH=amd64
CGO_ENABLED=0`, then stage the Wasm, input, runner, and measurement
scripts on the AMD64 host with Node and Bun.

## M4 Max measurements

At 1 MiB the four optimized kernels reached 43,926–45,562 MiB/s
on V8, 46,875–54,615 MiB/s on JavaScriptCore, and 45,509–46,579 MiB/s
on Wago in direct pairs against stock AssemblyScript SIMD.
Wago reached 2.06–2.12× stock SIMD and 0.99–1.02× the matched control.
The matched control keeps the existing as-simd loop scheduling.
JavaScriptCore's two FP64 kernels reached 1.12× and 1.16× the matched
control. The FP32 cases were within 1% of it.
[M4 report](results/arm64-report.md) · [M4 samples](results/arm64-samples.tar.gz).

## Ryzen 9 5950X measurements

At 1 MiB the optimizer beat stock SIMD, the matched as-simd control,
and the handwritten reciprocal loop in all four kernels on all three
engines. Each column below gives the range across those kernels.

| Engine | Optimized MiB/s in stock pairs | vs. stock SIMD | vs. matched control | vs. handwritten |
|---|---:|---:|---:|---:|
| V8 | 35,003–36,485 | 1.57–2.42× | 1.76–2.41× | 1.05–1.38× |
| JavaScriptCore | 34,157–35,691 | 1.57–2.32× | 1.75–2.34× | 1.08–1.17× |
| Wago | 32,711–33,737 | 1.75–2.39× | 1.68–2.32× | 1.72–1.78× |

[Ryzen report](results/x64-report.md) · [Ryzen samples](results/x64-samples.tar.gz).

## Loop-invariant runtime divisors

A speed build targeting ARM64 or AMD64 and V8, JavaScriptCore, or Wago
also specializes count-down SIMD loops whose divisor is a stable
scalar splat or vector local. Spans of at least 32 vectors check the
divisor once. Every lane must be a signed power of two with a normal
reciprocal. The guard uses GP integers for scalar splats and packed
integer operations for vector divisors. In the fast loop, multiplication
rounds once at the original width. When the check fails, the original
division loop runs with its existing as-simd scheduling.

The runtime corpus loads divisor settings from memory. Its handwritten
control hoists a division of one by the supplied divisor. That control
assumes exact reciprocals. The independent checker varies every normal
exponent and exercises out-of-range and non-power divisors, signed
zeros, NaNs, overlap, and partial writes before traps.
Set `AS_SIMD_RUNTIME_RECIPROCAL=0` to isolate this schedule.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t build -- sh corpora/float-reciprocal/run.sh build "$arch" float-reciprocal-runtime
atock -t bench -d 'as-simd: loop-invariant reciprocals' -e 3m -- \
  env AS_SIMD_BUN="$(command -v bun)" sh corpora/float-reciprocal/run.sh measure "$arch" float-reciprocal-runtime
node corpora/float-reciprocal/report.mjs "build/float-reciprocal-runtime/$arch/results"
```

At 1 MiB, these are the ranges over all four runtime-divisor kernels.
MiB/s is from the direct pair with stock SIMD. Speedups are medians of
paired ratios.

| Host | Engine | Optimized MiB/s | vs. stock SIMD | vs. matched control | vs. handwritten |
|---|---|---:|---:|---:|---:|
| Ryzen 5950X | V8 | 33,015–35,308 | 1.63–2.31× | 1.71–2.35× | 1.00–1.02× |
| Ryzen 5950X | JavaScriptCore | 34,378–35,592 | 1.60–2.41× | 1.65–2.36× | 1.05–1.11× |
| Ryzen 5950X | Wago | 29,418–34,130 | 1.78–2.39× | 1.57–2.29× | 1.55–1.60× |
| M4 Max | V8 | 57,537–57,571 | 1.00× | 1.00–1.13× | 1.00–1.01× |
| M4 Max | JavaScriptCore | 56,322–63,650 | 1.01–1.21× | 1.14–1.32× | 1.00–1.10× |
| M4 Max | Wago | 56,587–56,805 | 2.06–2.07× | 1.00–1.28× | 2.05–2.08× |

The timed settings use exact reciprocals at both buffer sizes. The
fallback was checked for correctness. Each tuned default rebuilt byte
for byte against its timed optimized module.
[Ryzen report](runtime-results/x64-report.md) · [Ryzen samples](runtime-results/x64-samples.tar.gz) ·
[M4 report](runtime-results/arm64-report.md) · [M4 samples](runtime-results/arm64-samples.tar.gz).
