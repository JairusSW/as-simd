# Packed Q15 gains from FP32 code

The transform can replace two widened FP32 multiplies, their rounding
and conversions, and the final signed narrow with one packed Q15
multiply for a single gain on PCM16 input. It uses interval bounds to
prove the source multiply and any bias are exact in binary32. The two
widened halves must come from the same saved vector.
[WebAssembly Q15 semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-iq15mulrsat).

Q15 rounds halfway values toward positive infinity, which matches
`floor(x * gain + 0.5)`. For nearest-even, the transform detects
halfway inputs and subtracts one from odd Q15 results. For
`trunc(x * gain - 0.5)`, it subtracts one on positive Q15 results
and halfway inputs. All corrections use packed halfword arithmetic.

The corpus covers audio gain with both rounding modes and biased sensor
calibration. It checks every signed 16-bit sample against the scalar
formula at both alignments, and compares overlaps and writes before
traps. The matched control uses the prior widened integer SIMD lowering.
The handwritten baseline uses packed Q15 in stock ASC.

```sh
arch=arm64
export AS_SIMD_Q15_CORPUS=1
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/integer-float.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: packed fractional Q15' -- \
  sh corpora/bit-select/integer-float.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-integer-float.mjs "build/fractional-q15/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
