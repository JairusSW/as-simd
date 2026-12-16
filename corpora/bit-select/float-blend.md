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
