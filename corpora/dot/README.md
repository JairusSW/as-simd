# Byte dot products from ordinary SIMD

The [corpus](bytes.ts) uses signed halfword dot products after widening its
byte inputs. Two narrow results normally need two widening paths, two dot
products and a packing instruction. The transform checks that each low and
high half comes from the same byte vector, that every weight is in 0–127,
and that each adjacent pair fits in a signed halfword. Those bounds let it
use a byte dot with the same result across Relaxed SIMD implementations.
[Relaxed SIMD semantics](https://github.com/WebAssembly/relaxed-simd/blob/main/proposals/relaxed-simd/Overview.md#relaxed-integer-dot-product)

For unsigned samples and constant weights, the transform flips each sample's
sign bit and adds back 128 times the sum of the two weights. The clipped-color
control keeps its saturating narrow, since its unsigned sum can exceed 32,767.
When a signed pair dot feeds a pairwise widening add, the optimizer emits
the four-byte dot directly.

The [zlib encoder](../zlib/encode.ts) uses the same unsigned recentering
for Adler-32. It applies the weighted correction once after the grouped
loop. The ordinary sum can use unsigned widening or a second byte dot
with a constant correction, depending on the engine.

## Throughput

These rates are MiB/s of input at 64 KiB. The quantized kernels compare
plain SIMD with the automatic rewrite. The zlib row compares with the
previously selected as-simd profile. JavaScript rates combine medians from
opposite module orders, with a shared control in separate comparison pairs.

| Host and workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| M4 Max signed byte pairs | 16,882 → 40,504 | 18,211 → 55,297 | 14,829 → 21,642 |
| M4 Max signed groups of four bytes | 15,961 → 39,419 | 17,004 → 59,188 | 14,224 → 19,091 |
| M4 Max unsigned pixel filter | 15,368 → 46,100 | 23,867 → 43,319 | 18,865 → 24,388 |
| M4 Max complete zlib encoder | 17,710 → 24,504 | 23,890 → 36,393 | 14,166 → 14,987 |
| Ryzen signed byte pairs | 18,048 → 37,506 | 17,559 → 38,070 | 10,183 → 1,514 |
| Ryzen signed groups of four bytes | 14,393 → 28,840 | 13,580 → 31,019 | 9,592 → 1,364 |
| Ryzen unsigned pixel filter | 14,796 → 45,125 | 23,659 → 48,162 | 13,786 → 1,535 |
| Ryzen complete zlib encoder | 13,951 → 15,016 | 13,529 → 16,420 | 10,347 → 1,333 |

The ARM64, x64 V8, and x64 JavaScriptCore profiles select byte dots
when Relaxed SIMD is enabled. Adler-32 uses both byte dots for JavaScriptCore
and the weights-only schedule for V8 and ARM64 Wago. The last column's Ryzen
rows show the forced byte-dot experiment. Wago on AMD64 selects its
standard SIMD schedule. The build compares each default against its measured
module byte for byte. Set `AS_SIMD_BYTE_DOT=0` or `AS_SIMD_ADLER_BYTE_DOT=0`
to isolate the corresponding pass.

The M4 was on AC with virtualization and desktop activity. Both 64 KiB and
1 MiB captures are archived for each host. [Paired samples](byte-results).

## Reproduce

Use the [pinned compiler and input](../README.md#build-the-24-standalone-programs)
and the [Wago stream runner](../stream-order#reproduce) built at revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`. The runner sets
`JSC_useWasmRelaxedSIMD=1` for Bun and records that setting. The build checks
the dot results against scalar products and checks complete zlib streams
against Node's independent inflater. The raw Adler-32 check also uses
wrapping seeds, all-255 inputs, and lengths on either side of group boundaries.

```sh
npm run build:transform
arch=arm64
sh corpora/dot/build-bytes.sh "$arch"
node corpora/zlib/check-adler-groups.mjs --byte-dots
python3 ~/benchmark-lock.py --wait --owner as-simd-byte-dots -- \
  sh corpora/dot/measure-bytes.sh "$arch" build/twitter.min.json \
  build/byte-dots/results "$WAGO_STREAM_RUNNER"
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json build/byte-dots/results
```

Use `x64` on Hub. Pass `corpora/dot/byte-results` to the report command
to verify the archived module hashes, input hash, and both sample orders.
