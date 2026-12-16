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

## Paired results

The table covers the two 64-bit kernels on 1 MiB input planes. The
rates use the aligned stock-SIMD pairs. Speedup ranges cover both
placements and use the matched control or stock pairs independently.
The compared loops used the exact same AssemblyScript expressions.

| Host | Engine | Schedule | Aligned MiB/s | vs. stock SIMD | vs. prior as-simd |
| --- | --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | Mixed | 30,099–30,890 | 1.91–2.31× | 1.92–2.33× |
| M4 Max | JavaScriptCore | Factored SIMD | 28,273–28,687 | 1.92–2.00× | 1.90–1.99× |
| M4 Max | Wago | Factored SIMD | 22,181–22,440 | 1.51–1.56× | 1.51–1.56× |
| Ryzen 5950X | V8 | Factored SIMD | 20,848–20,931 | 1.99–2.80× | 1.48–1.58× |
| Ryzen 5950X | JavaScriptCore | Mixed | 14,020–14,312 | 2.16–2.37× | 1.89–2.08× |
| Ryzen 5950X | Wago | Factored SIMD | 15,727–15,781 | 1.83–1.95× | 1.41–1.45× |

The biggest gains over handwritten factored SIMD were on the 64-bit
kernels. The 16- and 32-bit kernels often matched the existing transform.
[Apple captures and module hashes](results/cd8a3299/arm64) and
[Ryzen captures and module hashes](results/cd8a3299/x64) include individual
results for all four kernels, two buffer sizes, and both module orders.
Rebuild `cd8a3299`, extract the archive into the matching build output,
and run the reporter to check the input and module hashes.
