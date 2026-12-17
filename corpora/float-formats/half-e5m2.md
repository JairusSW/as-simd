# Binary16 to E5M2 conversion

Binary16 and E5M2 share the exponent layout. The conversion rounds off
eight fraction bits. Adding `0x7f` and the retained low bit implements
nearest-even rounding. The saturating path rounds magnitudes from
`0x7b80` through infinity to the largest E5M2 finite magnitude. Both modes
preserve signed zero and canonicalize NaNs to `0x7e`. These results follow
the conversion requirements in [OFP8 1.1, §5.2 and Appendix A](https://www.opencompute.org/documents/ocp-8-bit-floating-point-specification-ofp8-revision-1-1-final-pdf/).

With SIMD disabled, one `u64` carries four binary16 encodings. Removing the
signs before rounding leaves enough room for each lane's carry. Two
additional packed additions detect saturation and NaNs. The fast loop
reads two words and stores eight E5M2 bytes. Scalar iteration handles
unsafe forward overlaps, potential memory traps, and the final short tail.

The x64 SIMD schedule adds the rounding bias directly to the signed
encoding. A carry through the sign bit is possible only for a NaN, which
is replaced with the canonical code. The masked magnitude fits in a signed
halfword, so signed comparisons detect overflow and NaNs. The transform
selects this schedule for the x64 V8, JavaScriptCore, and Wago speed profiles.

## Ryzen 9 5950X

Throughput is MiB/s of binary16 input at 1 MiB. Each speedup is the median
of 18 paired samples across both orders. Each column uses its own
baseline pair. AssemblyScript 0.28.21 compiled the modules, and the runs
used logical CPU 2, Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`.

| Runtime | Conversion | Packed SWAR MiB/s | vs. scalar | Signed SIMD MiB/s | vs. old SIMD | Mixed MiB/s | vs. old SIMD |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | Saturating | 3,396 | 2.27× | 7,298 | 1.29× | 5,057 | 0.90× |
| V8 | Non-saturating | 3,759 | 2.53× | 7,326 | 1.29× | 5,551 | 0.97× |
| JavaScriptCore | Saturating | 3,030 | 2.05× | 12,942 | 1.35× | 5,136 | 0.54× |
| JavaScriptCore | Non-saturating | 3,537 | 2.43× | 13,118 | 1.38× | 5,833 | 0.61× |
| Wago | Saturating | 2,378 | 2.08× | 12,766 | 1.25× | 3,990 | 0.39× |
| Wago | Non-saturating | 2,553 | 2.24× | 12,747 | 1.25× | 4,224 | 0.42× |

The mixed schedule converts half a tile with SIMD and half with integer
words, then packs the two halves into one SIMD store. It lost throughput
on all three runtimes.

A second capture measured the Wasm emitted by the transform with automatic
selection. This includes the transform's normal optimization passes.

| Runtime | Saturating MiB/s | vs. old SIMD | Non-saturating MiB/s | vs. old SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 19,565 | 3.36× | 19,368 | 3.36× |
| JavaScriptCore | 13,086 | 1.37× | 13,242 | 1.38× |
| Wago | 16,137 | 1.40× | 14,794 | 1.41× |

## Reproduce

```sh
atock -t build -- sh corpora/float-formats/half-e5m2.sh build
atock -t test -- sh corpora/float-formats/half-e5m2.sh verify
atock -t bench -d 'as-simd: binary16 to E5M2' -- sh corpora/float-formats/half-e5m2.sh measure
sh corpora/float-formats/half-e5m2.sh report
atock -t build -- npm run build:transform
atock -t build -- sh corpora/float-formats/half-e5m2.sh build-auto
atock -t test -- sh corpora/float-formats/half-e5m2.sh verify-auto
atock -t bench -d 'as-simd: automatic x64 E5M2' -- sh corpora/float-formats/half-e5m2.sh measure-auto
sh corpora/float-formats/half-e5m2.sh report-auto
```

The oracle covers all 65,536 binary16 encodings in both modes, unaligned
addresses, short tails, overlaps, and writes before traps. The report
checks the measured Wasm and input hashes. The archive contains Wasm
modules, input hashes, sample timings, and the reports at 64 KiB and
1 MiB. Regenerate the input with
`node corpora/float-formats/input.mjs build/half-e5m2/input.bin fp8-convert`
and copy it to `build/half-e5m2/deploy/input.bin` to replay both reports.
[Raw Ryzen capture](results/half-e5m2-x64.tar.gz).
