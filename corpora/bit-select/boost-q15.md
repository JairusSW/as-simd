# Saturating PCM16 gains above unity

The transform splits a signed gain whose magnitude is between one and
two into a signed unit term and a Q15 fraction. It computes the fraction
with a packed rounded multiply and combines it with the original sample
through saturating addition or subtraction. The proof bounds the original
FP32 multiply and any rounding bias so both are exact.
[WebAssembly Q15 semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-iq15mulrsat).

For nearest-even, the unit term changes the parity of the rounded
result. The rewrite uses the sample and rounded fraction to determine
the parity, then corrects halfway cases before saturation. For biased
truncation, the input sign determines whether the full scaled sample is
positive. Applying both corrections before saturation preserves the
asymmetric signed 16-bit rails.

The corpus covers makeup gain, phase inversion with gain, and two
signed sensor calibrations. Its scalar oracle sweeps all 65,536 input
codes on both buffer alignments, and the stream checks cover overlap and
partial writes before memory traps. The control uses widened integer
SIMD through the earlier fixed-point pass.

## Measured profiles

Speedups are geometric means across 64 KiB and 1 MiB at both alignments,
shown as the range over the four kernels. Makeup gain throughput is for
aligned 1 MiB in the pair against stock SIMD.

| Host | Runtime | Makeup gain MiB/s | vs. stock | vs. widened integer SIMD | vs. handwritten packed SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| M4 Max | V8 | 50,901 | 1.71–3.91× | 1.77–2.22× | 0.92–1.46× |
| M4 Max | JavaScriptCore | 56,571 | 1.49–3.92× | 1.98–2.83× | 0.99–1.21× |
| M4 Max | Wago | 39,719 | 1.41–2.14× | 1.57–1.90× | 1.34–1.59× |
| Ryzen 9 5950X | V8 | 35,333 | 2.31–5.58× | 1.33–1.64× | 1.51–2.09× |
| Ryzen 9 5950X | JavaScriptCore | 26,714 | 1.76–3.39× | 1.59–2.13× | 0.98–1.11× |
| Ryzen 9 5950X | Wago | 17,908 | 1.97–2.97× | 1.08–1.29× | 1.43–1.54× |

The largest gap against handwritten packed SIMD was V8's one-byte-offset
makeup gain at 1 MiB on M4 Max. It reached 0.76× the handwritten build.
The same case still improved on the widened integer control.

All six engine and architecture profiles select the packed boost by
default. Set `AS_SIMD_Q15_BOOST=0` to disable it or set both
`AS_SIMD_FRACTIONAL_Q15=1` and `AS_SIMD_Q15_BOOST=1` to enable it
explicitly. The `verify-selected` action compares the selected binaries
with the measured ones.
[M4 Max receipts](boost-q15-results/9bdb5e29/arm64) ·
[Ryzen receipts](boost-q15-results/9bdb5e29/x64).

## Reproduce

```sh
arch=arm64
export AS_SIMD_Q15_CORPUS=boost
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/integer-float.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: saturating packed Q15 gain' -- \
  sh corpora/bit-select/integer-float.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-integer-float.mjs "build/boost-q15/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
