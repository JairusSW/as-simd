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
