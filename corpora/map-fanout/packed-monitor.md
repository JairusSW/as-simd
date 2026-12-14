# Quantization, fingerprints, and meters

The PCM16 and luma examples each use four ordinary AssemblyScript
loops. The first quantizes and packs FP32 values. The second writes
64-bit fingerprints for the packed output. The final two loops
compute a statistic and a threshold count from those same bytes.

as-simd can forward each packed vector to both consumers. The
fingerprint splits into two independent GP word chains. The meter
keeps counts and luma sums in SIMD lanes until the end of a batch.
The bounds and alias checks cover both output spans and the full
FP32 input span. If the guard fails, the four original loops retain
their order and writes before traps. The statistics consume the
packed samples while the fingerprint chains stay in GP registers.

## Apple M4 Max results

Rates are input MiB/s for the 1 MiB audio-range fixture. The stock and
automatic columns come from the same paired runs. The other speedups
come from separate paired measurements against the same automatic
module. The partial-fusion control forwards quantized samples to the
fingerprint loop and computes the meter in separate passes. The fused
SIMD control forwards to both consumers and uses SIMD for the
fingerprint.

| Kernel | Engine | Stock SIMD | Automatic | vs. stock | vs. partial fusion | vs. fused SIMD | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PCM16 | V8 | 8,379 | 31,325 | 3.74× | 2.10× | 2.10× | 1.54× |
| PCM16 | JavaScriptCore | 8,764 | 31,019 | 3.54× | 2.25× | 2.11× | 1.53× |
| PCM16 | Wago | 7,496 | 16,025 | 2.14× | 1.56× | 1.15× | 1.23× |
| Luma | V8 | 12,176 | 40,938 | 3.36× | 1.78× | 1.74× | 1.58× |
| Luma | JavaScriptCore | 13,907 | 36,458 | 2.62× | 1.55× | 1.69× | 1.43× |
| Luma | Wago | 14,146 | 26,066 | 1.84× | 1.31× | 1.21× | 1.09× |

The staged schedule issues the first GP chain phase before computing the
meter. It stayed within roughly 4% of the default across the measured
pairs. Two-vector grouping helped some luma cases and slowed larger
PCM16 inputs on V8 and JavaScriptCore. The default keeps four-vector
groups on those engines and indexed eight-vector groups on Wago.
Wago's 1 KiB gains over stock were 1.07–1.14×. The capture used AC
power and recorded background activity.

## Reproduce

```sh
sh corpora/map-fanout/packed-fingerprint.sh build monitor
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed monitoring' -- \
  sh corpora/map-fanout/packed-fingerprint.sh measure monitor
node corpora/map-fanout/report-packed-fingerprint.mjs --monitor
```

The bit-level oracle compares output samples, fingerprint words,
and both statistics. It exercises raw binary32 NaNs, infinities,
signed zeros and ties, along with overlapping spans, partial traps,
and counts around batch boundaries.
The [ARM64 capture](packed-monitor-arm64.tar.gz) includes the Wasm
modules and nine-sample receipts in both orders at 1 KiB, 64 KiB,
and 1 MiB. The report verifies the input and module hashes, alignment,
sample counts, and the pinned Wago revision.
The earlier fingerprint and meter modules rebuilt byte for byte
under all three ARM64 profiles. An x64-profile module with
four-vector forwarding also passed the oracle on the ARM64 host.
