# Thresholds over selected labels

A pipeline can select between two constant labels with `v128.bitselect`
and immediately compare the selected label with a cutoff. When the
selection mask contains only whole-lane zeros or ones, as-simd evaluates
the comparison on the two labels at compile time. If they give opposite
answers, the result is the original mask or its complement. The mask
still runs exactly once. This works for signed and unsigned integer
comparisons on 8-, 16-, and 32-bit lanes.

A byte predicate cannot select whole halfwords. When the two labels
differ only in the sign bit, the transform can test that bit directly
with any mask. Other partial masks keep the original expression. When
both label comparisons give the same answer, the original expression
preserves any trapping load in the mask.

The AssemblyScript corpus includes a pixel confidence map, a signed
audio status test, and a field range validator. It builds stock SIMD,
handwritten SIMD, and as-simd with the fusion enabled and disabled.
It also builds the direct SIMD-free polyfill and both SIMD-free optimizer
profiles. The build checks tails, unaligned addresses, overlap, and
memory-boundary behavior.

## M4 Max

The 1 MiB aligned rates below are MiB/s of input. The numbers in
parentheses compare native as-simd with stock SIMD and optimized SWAR
with the otherwise identical SWAR build with this rule disabled.

| Runtime | Native confidence / audio / field | SWAR confidence / audio / field |
| --- | --- | --- |
| V8 | 36,945 (1.01×) / 37,320 (1.00×) / 37,855 (1.24×) | 11,179 (1.42×) / 9,389 (1.41×) / 9,456 (1.48×) |
| JavaScriptCore | 36,426 (1.00×) / 35,350 (0.99×) / 37,632 (0.99×) | 12,493 (1.48×) / 9,855 (1.40×) / 11,498 (1.47×) |
| Wago | 33,326 (1.68×) / 26,443 (1.86×) / 23,023 (1.36×) | 8,512 (1.32×) / 7,801 (1.36×) / 6,201 (1.49×) |

Across both buffer sizes and placements, the fusion improved optimized
SWAR by 32–57% against its disabled control. The SWAR path measured
0.21–0.55× the throughput of stock SIMD. Wago's native profile reached
1.14–1.49× the handwritten SIMD comparator. V8 measured 0.91–1.01×
against handwritten SIMD and JavaScriptCore measured 1.00–1.46×.
[Raw samples, module hashes, and complete throughput tables](label-threshold-results/arm64).

## Ryzen 9 5950X

The same 1 MiB aligned comparison ran on logical CPU 2.

| Runtime | Native confidence / audio / field | SWAR confidence / audio / field |
| --- | --- | --- |
| V8 | 24,048 (2.58×) / 23,868 (1.63×) / 23,334 (2.29×) | 4,368 (1.47×) / 4,108 (1.56×) / 3,653 (1.46×) |
| JavaScriptCore | 23,226 (1.28×) / 23,240 (1.08×) / 22,717 (1.35×) | 4,813 (1.43×) / 4,068 (1.45×) / 4,782 (1.42×) |
| Wago | 17,443 (1.85×) / 17,991 (1.63×) / 18,065 (1.85×) | 3,259 (1.43×) / 3,229 (1.57×) / 2,496 (1.43×) |

Across both sizes and buffer placements, native as-simd reached
1.43–3.09× stock SIMD in V8, 1.03–2.08× in JavaScriptCore, and
1.63–2.26× in Wago. With SIMD disabled, the fusion improved throughput
39–61% over the disabled control. That backend reached 0.19–0.46× stock
SIMD on these kernels.
[Raw samples, module hashes, and complete throughput tables](label-threshold-results/x64).

## Reproduction

V8 and JavaScriptCore measure independent pairs at 4 MiB per round.
Wago rotates the seven profiles at 32 MiB per round. Both use the
two process orders and the same pinned payload.

```sh
arch=arm64
atock -t build -- npm run build:transform
atock -t test -- sh corpora/bit-select/label-threshold.sh build "$arch"
atock -t bench -d 'as-simd: label threshold fusion' -e 5m -- \
  sh corpora/bit-select/label-threshold.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-label-threshold.mjs "build/label-threshold/$arch" "$phase"
done
```

Use `arch=x64` on AMD64. The report checks the payload, module hashes,
buffer placement, and both module orders. Set
`AS_SIMD_SELECTED_LABEL_THRESHOLD=0` to isolate the rewrite in another build.
