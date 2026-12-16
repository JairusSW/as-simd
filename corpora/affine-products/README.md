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
The native ARM64 and AMD64 speed profiles enable 64-bit factoring in
V8, JavaScriptCore, and Wago. ARM64 V8 and x64 JavaScriptCore also select
the mixed schedule for the two-input products. The verifier compares
the selected kernel bodies with the measured profiles via
`atock -t test -- sh corpora/affine-products/run.sh verify-default "$arch"`.
The 24-program cohort remained byte-identical across the six target and
engine profiles, and the existing qword product regression suite passed.
The same six speed profiles enable portable source factoring for 16-,
32-, and 64-bit lanes. The portable pass handles literal splats and lane
constructors, including constants reused through local variables. It can
carry a factored result in two words into a later vector operation. The
default SIMD-free modules match the measured allocation-free modules
byte for byte. Turning on this portable rule also left the 24-program
cohort byte-identical on all six profiles.

Use `AS_SIMD_FACTOR_INTEGER_PRODUCTS=0` to compare with the prior
compiler. Use `1` to try narrower native SIMD products or portable
factoring on a generic target. This setting also factors wrapping 32- and
64-bit scalar products after lowering. Run
`atock -t test -- sh corpora/affine-products/run.sh verify-portable "$arch"`
to compare the portable SIMD polyfill with and without factoring. This
check also validates that the Wasm contains no SIMD instructions. It
counts multiplies through helper calls, so an outlined product and an
inlined product count equally. Both portable counter kernels drop from
four to two GP multiplication sites. The sensor sum drops from eight to
four, and the PCM difference drops from sixteen to four. The portable
test covers valid overlapping spans, and the native test also covers
writes before traps.

To benchmark portable factoring, build the stock SIMD, boxed polyfill,
prior SIMD-free transform, and factored SIMD-free profiles together:

```sh
arch=arm64
atock -t build -- sh corpora/affine-products/run.sh build-portable "$arch"
atock -t bench -- sh corpora/affine-products/run.sh measure-portable "$arch"
for phase in 0 1; do
  node corpora/affine-products/report.mjs "build/affine-products/portable-$arch" "$phase" portable
done
```

## Paired results

The table covers the two 64-bit kernels on 1 MiB input planes. The
rates use the aligned stock-SIMD pairs. Speedup ranges cover both
placements and use the matched control or stock pairs independently.
The plain, control, factored, and mixed builds use the same AssemblyScript
expressions. The handwritten build factors the expressions in the source.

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

### Portable factoring at `1d1ca0ae`

At 1 MiB, factoring reached 1.54–3.53× the previous SIMD-free transform
on M4 Max and 2.49–3.63× on Ryzen. The best stock-SIMD comparison was
1.29× (JavaScriptCore on M4, counter residual). The counter merge and
sensor sum still allocated boxed inputs in their inner loops on M4.
The Ryzen builds still boxed inputs in all four loops. That allocation
kept those cases near 1–3% of stock SIMD throughput.

[M4 portable captures](results/1d1ca0ae/arm64) and
[Ryzen portable captures](results/1d1ca0ae/x64) include the direct boxed
polyfill and stock SIMD pairs. Rebuild `1d1ca0ae` to replay them.

### Keeping coefficients and inputs in words

The next pass keeps literal coefficients and their eligible input locals
in GP words. All four kernels have zero allocator calls in their hot
loops. The previous factored modules rebuilt byte for byte with coefficient
packing disabled. The new benchmark uses those exact modules as the
`word-boxed` control.

| Host and runtime | Counter merge, MiB/s at aligned 1 MiB | vs. stock SIMD | vs. boxed factoring |
| --- | ---: | ---: | ---: |
| M4 Max V8 | 10,685 | 0.80× | 36.53× |
| M4 Max JavaScriptCore | 17,942 | 1.30× | 53.19× |
| M4 Max Wago | 13,418 | 1.01× | 56.25× |
| Ryzen 5950X V8 | 9,977 | 1.28× | 59.96× |
| Ryzen 5950X JavaScriptCore | 13,236 | 2.18× | 56.78× |
| Ryzen 5950X Wago | 6,467 | 0.90× | 42.74× |

Rates are from the stock-SIMD pairs. The speedup over boxed factoring
uses the independent matched pairs. At 1 MiB, the four kernels reached
20.86–68.19× boxed factoring and 0.21–2.22× stock SIMD on Ryzen across
both buffer placements. The portable defaults match these measured
modules. Set `AS_SIMD_PACKED_PRODUCT_CONSTANTS=0` to retain boxed inputs
while factoring their products.
[Paired M4 results and module hashes](results/cb46a73d/arm64) and
[paired Ryzen results and module hashes](results/cb46a73d/x64).

```sh
arch=arm64
atock -t build -- sh corpora/affine-products/run.sh build-unboxed "$arch"
atock -t bench -- sh corpora/affine-products/run.sh measure-unboxed "$arch"
for phase in 0 1; do
  node corpora/affine-products/report.mjs "build/affine-products/unboxed-$arch" "$phase" unboxed
done
```
