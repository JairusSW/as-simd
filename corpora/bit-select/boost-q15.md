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
