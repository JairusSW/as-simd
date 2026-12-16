# Exact square-root comparisons

A constant comparison against a rounded square root can use a
precomputed boundary in the input domain. The boundary is the square
of the midpoint between the two floating-point outputs on either side
of the comparison. The transform computes that number with integer
arithmetic and handles ties to even before selecting a representable
input cutoff. The compiled loop compares against the cutoff directly.

The lowering handles FP32 and FP64, all six comparisons, reversed
operands, and separate constants per SIMD lane. A less-than comparison
checks the nonnegative domain unless the input is already known
nonnegative, for example a squared difference. Signed zero, NaN,
infinity, and evaluation of potentially trapping operands follow
WebAssembly comparison semantics.

The corpus compares an IQ power gate, a projected distance filter, and
a binary64 radius gate. Each handwritten loop uses the equivalent
input-domain cutoff. The independent oracle compares scalar and
SIMD masks against Wasm `sqrt` near boundaries and checks that traps
preserve a single operand evaluation.

```sh
arch=arm64
out=build/sqrt-compare/$arch
atock -t build -- npm run build:transform
atock -t build -- sh corpora/sqrt-compare/run.sh build "$arch"
atock -t bench -d 'as-simd: square-root comparisons' -e 2m -- sh -ec '
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$2/phase-$phase" sh corpora/sqrt-compare/run.sh measure "$1"
  done
' sh "$arch" "$out"
node corpora/sqrt-compare/report.mjs "$out/phase-0" "$out"
node corpora/sqrt-compare/report.mjs "$out/phase-1" "$out" 1
```

Build with `arch=x64` on AMD64. Native speed profiles enable the pass
for V8, JavaScriptCore, and Wago on ARM64 and x64. Set
`AS_SIMD_SQRT_COMPARISONS=0` to disable it. Set
`AS_SIMD_SQRT_COMPARISONS=1` to enable it in a scalar-only build.
`run.sh modules` builds the fixtures without compiling the Wago runner.
`run.sh verify` checks that the default profile emits the same Wasm as
the explicitly enabled profile.

[`results/`](results/) contains the M4 and Ryzen 9 5950X samples and
throughput reports for V8, JavaScriptCore, and Wago. Phase 0 uses aligned
buffers and phase 1 shifts the buffers by one byte. The archives contain
both phases. The SHA-256 manifests identify the input, modules, and
archives used to produce the reports.

These are the geometric means across the three kernels at 1 MiB.

| Host | Runtime | Aligned MiB/s | Aligned vs. stock SIMD | Shifted MiB/s | Shifted vs. stock SIMD |
|---|---|---:|---:|---:|---:|
| M4 | V8 | 41,221 | 1.62× | 39,314 | 1.57× |
| M4 | JavaScriptCore | 41,374 | 1.50× | 41,084 | 1.56× |
| M4 | Wago | 33,405 | 1.50× | 28,743 | 1.31× |
| Ryzen 9 5950X | V8 | 26,900 | 2.49× | 26,736 | 2.46× |
| Ryzen 9 5950X | JavaScriptCore | 26,364 | 2.41× | 27,068 | 2.44× |
| Ryzen 9 5950X | Wago | 23,963 | 2.54× | 21,592 | 2.96× |

Across both input sizes, all 72 cases beat stock SIMD and 54 reached
1.5×. The automatic profile matched or beat the handwritten comparison
in 65 cases. The slowest result against handwritten code was 0.95×.
