# Exact fractional gains in integer SIMD

The transform can represent an FP32 lane as an integer numerator times a
power of two. It checks every intermediate numerator against the binary32
precision bound and supports denominators up to 2³⁰. Addition, subtraction,
and extrema align denominators with integer shifts. Multiplication combines
the denominators. Every nonzero supported value is a normal FP32 value,
and the proof rejects chains that could lose precision.
[WebAssembly floating-point representation](https://webassembly.github.io/spec/core/syntax/values.html#floating-point).

The last arithmetic shift implements floor. Adding one less than the
denominator before the shift implements ceiling. Signed truncation
applies that correction only to negative lanes. Nearest-even adds a
half-denominator bias adjusted by the parity of the floor, so it handles
ties on both sides of zero. Unsigned output still clamps negative results
to zero.

Set `AS_SIMD_DYADIC_FLOAT=1` to use the full rewrite on any profile, or
`0` to disable fractional lowering. The corpus includes
a 3:1 dry/wet audio mix, signed sensor calibration, and a depth map rounded
up for conservative depth testing. The test covers every 16-bit sample,
all eight low-bit patterns of the wet channel for rounding ties, both
alignments, overlapping buffers, and partial writes before traps.

## Apple M4 Max

Rates are input MiB/s at 1 MiB and phase zero against stock SIMD. Ratios
are geometric means across 64 KiB and 1 MiB at both alignments.

| Runtime | Kernel | Fixed-point MiB/s | vs. stock | vs. prior transform | vs. handwritten integer SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dry/wet mix | 11,164 | 1.09× | 1.09× | 1.08× |
| V8 | Sensor calibration | 15,333 | 1.00× | 0.75× | 1.37× |
| V8 | Conservative depth | 15,287 | 1.12× | 0.87× | 1.24× |
| JavaScriptCore | Dry/wet mix | 10,955 | 0.90× | 0.91× | 0.91× |
| JavaScriptCore | Sensor calibration | 15,338 | 0.75× | 0.75× | 1.00× |
| JavaScriptCore | Conservative depth | 15,329 | 0.87× | 0.87× | 0.88× |
| Wago | Dry/wet mix | 11,004 | 1.01× | 0.91× | 1.00× |
| Wago | Sensor calibration | 15,277 | 0.83× | 0.76× | 1.12× |
| Wago | Conservative depth | 15,169 | 0.87× | 0.87× | 0.99× |

The pass remains opt-in on ARM64 based on these results.
[Paired timings and hashes](dyadic-float-results/2aa1b663/arm64).

## Ryzen 9 5950X

The AMD64 V8 and Wago profiles use the full rewrite. The AMD64
JavaScriptCore profile uses it for ceiling-rounded unsigned output,
which gained 2.57× over its prior transform. The signed truncation
schedule lost 6% in JavaScriptCore. The table reports the full
experimental pass for all three engines.

| Runtime | Kernel | Fixed-point MiB/s | vs. stock | vs. prior transform | vs. handwritten integer SIMD |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dry/wet mix | 9,280 | 1.92× | 1.53× | 1.80× |
| V8 | Sensor calibration | 13,141 | 2.09× | 1.48× | 2.31× |
| V8 | Conservative depth | 14,750 | 3.13× | 2.66× | 2.30× |
| JavaScriptCore | Dry/wet mix | 6,632 | 1.10× | 1.10× | 0.95× |
| JavaScriptCore | Sensor calibration | 8,355 | 0.95× | 0.94× | 1.00× |
| JavaScriptCore | Conservative depth | 10,658 | 2.58× | 2.57× | 0.92× |
| Wago | Dry/wet mix | 7,615 | 1.76× | 1.63× | 1.20× |
| Wago | Sensor calibration | 11,214 | 1.75× | 1.68× | 1.37× |
| Wago | Conservative depth | 12,801 | 3.39× | 3.30× | 1.50× |

Rates and ratios use the same sizes and alignments as the Apple capture.
The `verify-selected` action compares the AMD64 default function bodies
with the measured variants and reruns the scalar oracle and trap tests.
[Paired timings and hashes](dyadic-float-results/2aa1b663/x64).

## Reproduce

```sh
arch=arm64
export AS_SIMD_DYADIC_CORPUS=1
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/integer-float.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: exact fractional gains' -- \
  sh corpora/bit-select/integer-float.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-integer-float.mjs "build/dyadic-float/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
