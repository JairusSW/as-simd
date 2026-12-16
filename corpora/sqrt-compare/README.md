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

Build with `arch=x64` on AMD64. The assembly keeps the same SIMD
and scalar APIs. Set `AS_SIMD_SQRT_COMPARISONS=1` to try the pass.

[`results/`](results/) contains the M4 and Ryzen 9 5950X samples and
throughput reports for V8, JavaScriptCore, and Wago. Phase 0 uses aligned
buffers and phase 1 shifts the buffers by one byte. The archives contain
both phases. The SHA-256 manifests identify the input, modules, and
archives used to produce the reports.
