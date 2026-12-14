# Native SIMD and GP scheduling for FP32 gain

The two schedules process two adjacent FP32 vectors per iteration. The
SIMD baseline multiplies both with `f32x4.mul`. The mixed schedule multiplies
the first vector with SIMD and scales the second with two packed integer adds.
The integer path checks that all four biased exponents are between 64 and 191
before adding one to each exponent field. Rectification clears each sign bit.
Other exponent classes use the SIMD operation, preserving subnormals, signed
zero, infinities, and WebAssembly NaN behavior. Both schedules retain the
single-vector loop for tails, forward-unsafe overlaps, and unchecked spans.

## Apple M4 Max

Throughput is input MiB/s for the 1 MiB audio-range fixture, reported as the
geometric mean of the median rates in forward and reverse profile order.

| Kernel | Engine | SIMD | Mixed | Mixed / SIMD |
| --- | --- | ---: | ---: | ---: |
| Audio gain | V8 | 49,883 | 44,830 | 0.90× |
| Audio gain | JavaScriptCore | 53,025 | 48,538 | 0.92× |
| Audio gain | Wago | 32,280 | 25,693 | 0.80× |
| Rectified gain | V8 | 49,793 | 41,623 | 0.84× |
| Rectified gain | JavaScriptCore | 52,321 | 38,908 | 0.74× |
| Rectified gain | Wago | 32,362 | 24,749 | 0.76× |

Pure SIMD led all 36 paired comparisons across the audio, sparse, and
wide-exponent fixtures at 64 KiB and 1 MiB. The extra range check and split
loads and stores increased the work for a loop that already scales four
values with one SIMD multiply. The hybrid schedule stays in the corpus.
The capture used AC power and the shared host lock. The raw V8 and
JavaScriptCore records also show virtualization and indexing activity.
The results measure end-to-end throughput.

## Reproduce

```sh
sh corpora/float-mix/scale-native.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: native FP32 scaling' -- sh corpora/float-mix/scale-native.sh measure
node corpora/float-mix/scale-native-report.mjs
```

The build validates both modules with strict Wasm SIMD and checks exceptional
values, overlap, tails, and partial traps in V8 and JavaScriptCore. The timed
runner compares outputs before sampling. The report verifies input and module
hashes, buffer alignment, execution order, sample counts, and the Wago revision.
The [raw ARM64 capture](scale-native-arm64.tar.gz) includes both Wasm modules
and the paired samples.
