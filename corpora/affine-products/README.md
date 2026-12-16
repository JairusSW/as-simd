# Factoring common SIMD lane products

When a wrapping integer sum or difference uses the same lane scale on
both inputs, the transform can apply the scale after the sum or
difference. The rule covers 16-, 32-, and 64-bit lanes and compares scales
per lane. It preserves evaluation order and the modular result, including
for unequal scales between lanes in the same vector.

The corpus applies the rule to modular counter sums and residuals, a
calibrated sensor sum, and a wrapping PCM difference. The handwritten
profile factors the products in the AssemblyScript source. The `factored`
profile lets the compiler do it and keeps SIMD arithmetic. The `mixed`
profile also enables the existing scheduler for two-input 64-bit products.
It can overlap the GP calculations with a neighboring SIMD product after
checking the spans and forward-overlap restrictions. The `control` uses
the existing transform with those two rules disabled.

The checker verifies reduced Wasm multiplication counts and uses an
independent modular integer oracle. It checks overlapping and unaligned
buffers, loop tails, and the stores that precede a trapping access.

```sh
arch=arm64
atock -t build -- sh -eu -c 'npm run build:transform; sh corpora/affine-products/run.sh build "$1"' sh "$arch"
atock -t bench -- sh corpora/affine-products/run.sh measure "$arch"
for phase in 0 1; do
  node corpora/affine-products/report.mjs "build/affine-products/$arch" "$phase"
done
```

Use `x64` for AMD64. On a Mac, cross-build the Wago runner with
`GOOS=linux GOARCH=amd64 CGO_ENABLED=0` and copy it to the AMD64 host
with the corresponding Wasm modules, input, and measurement scripts.
Set `AS_SIMD_FACTOR_INTEGER_PRODUCTS=1` to enable the experimental
rewrite for other programs. The same setting factors scalar products in
SIMD-free builds after lowering. Run
`atock -t test -- sh corpora/affine-products/run.sh verify-portable "$arch"`
to compare the portable SIMD polyfill with and without factoring. This
check also validates that the Wasm contains no SIMD instructions.
