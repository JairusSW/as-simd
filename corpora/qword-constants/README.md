# Constant 64-bit SIMD products

The transform lowers a wrapping `i64x2.mul` with a shared sparse
coefficient to up to four shifts, adds, subtracts, or negations. It finds
a signed-digit representation so a scale like 31 uses a left shift and
a subtraction. A second lowering handles unsigned 32-bit coefficients,
which may differ between the two lanes. It computes each low-word
product at full width and supplies the high-word contribution with a
32-bit vector multiply. Both lowerings evaluate the original input
exactly once. When this pass runs after loop scheduling, it improves
the SIMD portion of an existing mixed SIMD and GP loop.

The AssemblyScript fixtures cover polynomial hash steps, backward row
offsets, multiplicative counter hashing, and generator updates. The
handwritten profile uses shifts and widened products directly. An
independent oracle verifies 7,890 modular products and checks that an
effectful input runs once. The streaming comparisons check unaligned
and overlapping buffers, loop tails, and writes before a trap.

| Host | Runtime | Late lowering | Example at 1 MiB, aligned | MiB/s | vs. stock SIMD | vs. prior transform |
| --- | --- | --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | Sparse | Polynomial step | 37,922 | 1.40× | 1.40× |
| M4 Max | JavaScriptCore | Sparse and narrow | Generator step | 38,080 | 1.40× | 1.37× |
| M4 Max | Wago | Sparse | Row offset | 51,502 | 2.11× | 1.69× |
| Ryzen 5950X | V8 | Sparse and narrow | Generator step | 21,673 | 1.57× | 1.03× |
| Ryzen 5950X | JavaScriptCore | Narrow | Generator step | 22,377 | 2.04× | 1.12× |
| Ryzen 5950X | Wago | Sparse | Row offset | 27,236 | 2.02× | 1.30× |

The rates are from direct pairs with stock SIMD. The comparison with
the prior transform uses separate pairs in both module orders. M4 V8
and JavaScriptCore remained behind the handwritten row-offset loop
at one-byte offsets, at 0.69× and 0.66× respectively. The portable
32-bit partial-product lowering also slowed some M4 workloads, so it
ships only in the named profiles that benefited in this sweep. Set
`AS_SIMD_QWORD_CONSTANTS=0` to isolate the pass.
[M4 samples and Wasm](arm64.tar.gz) · [Ryzen samples and Wasm](x64.tar.gz).

```sh
arch=arm64
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/qword-constants/check.mjs
  sh corpora/qword-constants/run.sh "$1" build build/twitter.min.json
  sh corpora/qword-constants/run.sh "$1" qualify
  sh corpora/qword-constants/run.sh "$1" runner
' sh "$arch"

capture=$(mktemp -d)
tar -xzf "corpora/qword-constants/$arch.tar.gz" -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/qword-constants/report.mjs "$capture" "$capture/results" 0 65536 1048576
node corpora/qword-constants/report.mjs "$capture" "$capture/unaligned" 1 1048576
```

## Lowering before loop scheduling

The compiler can lower a cheap multiplier before the loop scheduler
assigns iterations to vector or GP arithmetic. Factoring still runs
first. V8 now does this for sparse coefficients, and JavaScriptCore
does it for both sparse coefficients and unsigned 32-bit coefficients.
Wago continues to lower constants after scheduling. Set
`AS_SIMD_QWORD_CONSTANTS_ORDER=late` to use the previous order.

With 1 MiB unaligned buffers, the table shows the rate in the stock
SIMD pair and ratios from the separate paired comparisons.

| Host | Runtime | Kernel | MiB/s | vs. stock | vs. late lowering | vs. handwritten |
| --- | --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | Row offset | 40,290 | 1.34× | 1.10× | 0.76× |
| M4 Max | JavaScriptCore | Row offset | 53,812 | 1.95× | 1.50× | 1.00× |
| M4 Max | JavaScriptCore | Counter hash | 54,670 | 1.96× | 1.47× | 0.99× |
| Ryzen 5950X | V8 | Row offset | 27,928 | 2.00× | 1.11× | 1.10× |
| Ryzen 5950X | JavaScriptCore | Counter hash | 29,447 | 2.71× | 1.65× | 1.41× |

M4 Wago's aligned row-offset loop dropped to 0.73× its late-lowered
rate in the early-lowering comparison. For Ryzen JavaScriptCore, the
row-offset body stayed byte-identical when lowering moved earlier, even
though its aligned paired rates varied. The selected changes match
the benchmarked Wasm modules exactly.
[M4 scheduling sweep](order-arm64.tar.gz) · [Ryzen scheduling sweep](order-x64.tar.gz).

```sh
export AS_SIMD_QWORD_ORDER_SWEEP=1
capture=$(mktemp -d)
tar -xzf corpora/qword-constants/order-arm64.tar.gz -C "$capture"
(cd "$capture" && shasum -c SHA256SUMS)
node corpora/qword-constants/report.mjs "$capture" "$capture/unaligned" 1 1048576
```
