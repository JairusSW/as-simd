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
