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

## Apple M4 Max

Rates below are input MiB/s at 1 MiB and phase zero against stock SIMD.
Ratios are geometric means across 64 KiB and 1 MiB at both alignments.

| Runtime | Kernel | Packed MiB/s | vs. stock | vs. widened integer SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Half-up audio gain | 56,670 | 4.32× | 1.96× | 1.03× |
| V8 | Nearest-even audio gain | 40,160 | 2.25× | 2.57× | 1.61× |
| V8 | Sensor calibration | 40,438 | 2.56× | 2.57× | 1.45× |
| JavaScriptCore | Half-up audio gain | 54,578 | 3.94× | 2.86× | 1.22× |
| JavaScriptCore | Nearest-even audio gain | 40,601 | 1.96× | 2.62× | 1.01× |
| JavaScriptCore | Sensor calibration | 40,152 | 1.97× | 2.61× | 1.00× |
| Wago | Half-up audio gain | 44,118 | 2.29× | 1.67× | 1.48× |
| Wago | Nearest-even audio gain | 31,657 | 1.55× | 1.99× | 1.64× |
| Wago | Sensor calibration | 31,667 | 1.65× | 2.00× | 1.55× |

[Paired timings and hashes](fractional-q15-results/4dfa2049/arm64).

The measured transform unrolled the packed loop by four for V8 and
JavaScriptCore and by eight for Wago. Each vector uses one Q15 multiply.
The widened control unrolls by the same amount and uses two 32-bit
vector multiplies per vector. The stock handwritten loops process one
vector per iteration.

## Ryzen 9 5950X

Rates and comparisons use the same sizes and alignments as the Apple
capture. The modules use standard SIMD with Relaxed SIMD disabled.

| Runtime | Kernel | Packed MiB/s | vs. stock | vs. widened integer SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Half-up audio gain | 35,659 | 6.14× | 1.79× | 1.48× |
| V8 | Nearest-even audio gain | 22,520 | 2.87× | 1.67× | 2.31× |
| V8 | Sensor calibration | 22,177 | 3.50× | 1.67× | 2.03× |
| JavaScriptCore | Half-up audio gain | 29,844 | 3.66× | 1.94× | 1.41× |
| JavaScriptCore | Nearest-even audio gain | 19,019 | 2.06× | 2.18× | 1.05× |
| JavaScriptCore | Sensor calibration | 19,054 | 2.06× | 2.18× | 1.08× |
| Wago | Half-up audio gain | 20,898 | 3.36× | 1.23× | 1.70× |
| Wago | Nearest-even audio gain | 14,459 | 2.15× | 1.28× | 1.60× |
| Wago | Sensor calibration | 14,173 | 2.18× | 1.25× | 1.52× |

[Paired timings and hashes](fractional-q15-results/4dfa2049/x64).

The ARM64 and AMD64 profiles for V8, JavaScriptCore, and Wago select
packed Q15 by default. Set `AS_SIMD_FRACTIONAL_Q15=0` to disable it or
`1` to enable it explicitly. The `verify-selected` action checks
the default builds against the measured modules.

## Reproduce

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
