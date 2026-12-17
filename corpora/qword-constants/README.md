# Constant 64-bit SIMD products

The transform lowers a wrapping `i64x2.mul` with a shared sparse
coefficient to up to four shifts, adds, subtracts, or negations. It finds
a signed-digit representation so a scale like 31 uses a left shift and
a subtraction. A second lowering handles unsigned 32-bit coefficients,
which may differ between the two lanes. It computes each low-word
product at full width and supplies the high-word contribution with a
32-bit vector multiply. Both lowerings evaluate the original input
exactly once. The pass runs after loop scheduling, so it can improve
the SIMD portion of an existing mixed SIMD and GP loop.

The AssemblyScript fixtures cover polynomial hash steps, backward row
offsets, multiplicative counter hashing, and generator updates. The
handwritten profile uses shifts and widened products directly. An
independent oracle verifies 7,890 modular products and checks that an
effectful input runs once. The streaming comparisons check unaligned
and overlapping buffers, loop tails, and writes before a trap.

| Host | Runtime | Selected lowering | Example at 1 MiB, aligned | MiB/s | vs. stock SIMD | vs. prior transform |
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
