# Packed nearest-even 16-bit blends

The transform recognizes FP32 1:1 and 3:1 blends of widened halfwords
that round to nearest-even and narrow to the original lane width. It
keeps both signed and unsigned inputs packed and reads each source once.
The 1:1 blend uses one packed unsigned average. The 3:1 blend uses two.
Signed samples use a sign-bit bias so the unsigned averages preserve
their order.
[WebAssembly rounded-average semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-iavgr).

For 3:1, one schedule computes an intermediate half-up result and uses
the two low input bits to detect ties. It subtracts one only when a tie
rounded to an odd result. The second schedule computes an intermediate
ceiling. It subtracts one when the weighted sum leaves a remainder of one
modulo four, and on odd half ties. Both schedules return nearest-even.
Set `AS_SIMD_FLOAT_BLEND=half-up` or `ceil` to test them explicitly.

The corpus includes a dry/wet audio mix, a luma blend, a center audio
channel, and an exposure mean. Its oracle covers all 65,536 codes in one
input and every low-three-bit pattern in the other. Overlap and trap tests
check the memory evaluation order. The control uses the widened integer
SIMD lowering.

## Apple M4 Max

The ARM64 V8 and JavaScriptCore profiles select ceiling with a correction
for the 3:1 blend. Wago uses the half-up intermediate for signed inputs
and ceiling for unsigned inputs. All three runtimes use the same packed
1:1 rounding. Set `AS_SIMD_FLOAT_BLEND=0` to disable the pass.

Rates are input MiB/s in the aligned 1 MiB pair with stock SIMD. Ratios
are geometric means across 64 KiB and 1 MiB at both alignments.

| Runtime | Kernel | Selected MiB/s | vs. stock | vs. widened integer SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dry/wet mix | 14,349 | 1.40× | 1.29× | 1.17× |
| V8 | Luma blend | 17,493 | 1.69× | 1.55× | 1.20× |
| V8 | Center channel | 26,993 | 2.14× | 1.74× | 1.31× |
| V8 | Exposure mean | 37,699 | 3.56× | 2.99× | 1.39× |
| JavaScriptCore | Dry/wet mix | 18,499 | 1.53× | 1.67× | 1.07× |
| JavaScriptCore | Luma blend | 24,157 | 1.95× | 2.16× | 1.10× |
| JavaScriptCore | Center channel | 30,246 | 2.16× | 2.40× | 1.01× |
| JavaScriptCore | Exposure mean | 37,699 | 3.26× | 3.59× | 1.07× |
| Wago | Dry/wet mix | 18,253 | 1.63× | 1.60× | 1.52× |
| Wago | Luma blend | 19,956 | 1.78× | 1.76× | 1.61× |
| Wago | Center channel | 21,343 | 1.55× | 1.72× | 1.35× |
| Wago | Exposure mean | 23,881 | 1.93× | 2.08× | 1.42× |

The `verify-selected` action checks the default output against the measured
variants. [Paired timings and hashes](float-blend-results/12f8e74d/arm64).

## Ryzen 9 5950X

The AMD64 profiles use the same schedule choices as ARM64. Rates and
ratios use the same sizes, alignments, and comparisons as the Apple run.

| Runtime | Kernel | Selected MiB/s | vs. stock | vs. widened integer SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dry/wet mix | 16,915 | 3.41× | 1.76× | 2.63× |
| V8 | Luma blend | 20,678 | 3.83× | 1.94× | 2.14× |
| V8 | Center channel | 22,761 | 3.85× | 2.31× | 2.33× |
| V8 | Exposure mean | 22,859 | 5.08× | 2.60× | 1.59× |
| JavaScriptCore | Dry/wet mix | 16,752 | 2.60× | 2.33× | 1.19× |
| JavaScriptCore | Luma blend | 20,267 | 5.81× | 2.84× | 1.20× |
| JavaScriptCore | Center channel | 21,210 | 3.48× | 3.12× | 1.22× |
| JavaScriptCore | Exposure mean | 21,895 | 7.40× | 3.79× | 1.27× |
| Wago | Dry/wet mix | 11,598 | 2.79× | 1.58× | 1.68× |
| Wago | Luma blend | 13,688 | 4.42× | 1.63× | 1.85× |
| Wago | Center channel | 15,562 | 3.28× | 1.91× | 1.77× |
| Wago | Exposure mean | 17,096 | 5.47× | 2.03× | 1.90× |

[Paired timings and hashes](float-blend-results/12f8e74d/x64).

## Reproduce

```sh
arch=arm64
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/bit-select/float-blend.sh build "$1"
' sh "$arch"
atock -t bench -d 'as-simd: packed nearest-even blends' -- \
  sh corpora/bit-select/float-blend.sh measure "$arch"
for phase in 0 1; do
  node corpora/bit-select/report-float-blend.mjs "build/float-blend/$arch" "$phase"
done
```

Use `x64` for the AMD64 profile.
