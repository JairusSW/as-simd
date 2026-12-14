# Packed binary32 scaling by powers of two

The ARM64 speed profiles recognize AssemblyScript `f32x4.mul` by a
positive power-of-two literal and `f32x4.div` by the same kind of
literal. In a SIMD-free counted loop, the transform packs two binary32
values in each 64-bit GP word. The two highest exponent bits differ
exactly at biased exponents 64–191. An exponent change of up to 63 in
either direction keeps both results normal, leaving their signs and
significands intact. One integer add or subtract scales both lanes
without carrying across their boundary.

At 1 KiB and above, the profile samples five pairs spread over the
span. With at least four eligible pairs, it checks each tile and uses
packed exponent arithmetic for eligible tiles. The floating-point path
handles the other tiles, including signed zero, subnormals, overflow,
infinities, and NaNs. Bounds and overlap checks preserve load and store
ordering where a call might trap or overwrite unread input. The
conformance check covers every exponent with both signs and four
significands, an all-normal span that exercises the packed path,
unaligned and overlapping buffers, and partial writes before traps.
[WebAssembly floating-point arithmetic](https://webassembly.github.io/spec/core/exec/numerics.html#op-fmul).

## M4 Max throughput

These input MiB/s rates use 1 MiB of finite audio-range values and
combine nine-sample medians from opposite orders. The host ran on AC
with background virtualization and Docker activity.

| Runtime | Operation | Plain SIMD | Previous SWAR | Handwritten SWAR | New SWAR |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Gain ×2 | 53,753 | 23,686 | 19,794 | 35,538 |
| JavaScriptCore | Gain ×2 | 55,542 | 23,988 | 20,166 | 37,238 |
| Wago | Gain ×2 | 27,237 | 14,126 | 9,414 | 18,330 |
| V8 | Attenuate ×0.25 | 55,188 | 23,952 | 20,168 | 35,166 |
| JavaScriptCore | Attenuate ×0.25 | 55,988 | 24,437 | 20,812 | 38,357 |
| Wago | Attenuate ×0.25 | 27,726 | 14,159 | 9,392 | 18,783 |

Across the three kernels and runtimes at 1 MiB, the sampled schedule
reached 1.30–1.57× the previous SWAR path on audio-range input and
1.22–1.32× when one value in roughly every 251 came from a wider range.
On the full-exponent fixture, the range was 0.98–1.04× at 1 MiB
and 0.96–1.02× at 64 KiB. The unconditional tile check lost throughput
on the full-exponent fixture.
[Verified rates and raw samples](scale-arm64.tar.gz).

## Reproduce

```sh
npm run build:transform
out=build/float-formats/fp32-scale
runner=build/fp32-scale-wago
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/stream-order/wago.go
python3 ~/benchmark-lock.py --wait --planned-minutes 6 --owner 'as-simd: FP32 exponent scaling' -- \
  sh corpora/float-mix/scale.sh "$runner/wago"
node corpora/float-mix/scale-report.mjs "$out"
```

Set `AS_SIMD_WORD_FLOAT_SCALE=0` to restore the previous route. The
`bucket` and `probe` settings reproduce the unconditional tile check and
the original three-probe experiment, respectively.
