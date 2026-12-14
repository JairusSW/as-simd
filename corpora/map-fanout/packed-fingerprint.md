# Quantization with forwarded fingerprints

The two kernels convert FP32 inputs to PCM16 or unsigned image bytes and
fingerprint each packed output vector. The AssemblyScript source uses
ordinary SIMD and two loops. The PCM loop loads 32 input bytes per 16-byte
output, while the image loop loads 64.

as-simd recognizes the different input stride and checks the full source
and destination spans before fusing the loops. It forwards the packed
vector directly to the fingerprint consumer. The SIMD instructions do
the quantization, while GP instructions compute the independent 64-bit
fingerprints in phases across several vectors. The original execution
order remains available on overlapping or out-of-bounds spans.

## Apple M4 Max

Rates are input MiB/s for the 1 MiB audio-range fixture. The stock SIMD
and automatic rates come from the same forward and reverse comparisons.
The other columns use separate paired measurements against automatic.
The fused SIMD control also forwards the packed vector but keeps its
fingerprint operations in SIMD. The clamp-only control keeps both
passes and applies the float-to-integer clamp fusion.

| Kernel | Engine | Stock SIMD | Automatic | Speedup | Automatic / clamp-only | Automatic / fused SIMD | Automatic / handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PCM16 | V8 | 12,195 | 33,121 | 2.72× | 2.20× | 1.95× | 1.12× |
| PCM16 | JavaScriptCore | 14,551 | 33,440 | 2.30× | 1.97× | 1.96× | 1.21× |
| PCM16 | Wago | 12,726 | 19,000 | 1.49× | 1.36× | 1.24× | 1.04× |
| Image bytes | V8 | 17,183 | 47,448 | 2.76× | 1.96× | 1.87× | 1.16× |
| Image bytes | JavaScriptCore | 20,470 | 46,100 | 2.25× | 1.78× | 1.84× | 1.06× |
| Image bytes | Wago | 18,317 | 28,753 | 1.57× | 1.26× | 1.28× | 1.08× |

V8 and JavaScriptCore select groups of four. The original JavaScriptCore
eight-group pixel build peaked at about 18–20 thousand MiB/s on the
64 KiB and 1 MiB fixtures, versus about 45–46 thousand for groups of
four. Wago uses eight groups with indexed addresses and packs the two
fingerprint words into one vector store. At 1 KiB it reached 1.04–1.05×
stock SIMD, with larger gains at 64 KiB and 1 MiB. The archived samples
include host snapshots and the initial JavaScriptCore width comparison.

## Reproduce

```sh
sh corpora/map-fanout/packed-fingerprint.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed quantization and fingerprints' -- \
  sh corpora/map-fanout/packed-fingerprint.sh measure
node corpora/map-fanout/report-packed-fingerprint.mjs
```

The oracle checks the packed PCM and pixel bytes, exact fingerprint
words, and whole-memory parity around overlap and partial traps. Wago
also compares every profile on a shared sample that includes NaNs,
infinities, signed zeros, and ties.
The [ARM64 capture](packed-fingerprint-arm64.tar.gz) contains the Wasm
modules, raw measurements, and summary at all three sizes. The report
checks the input and module hashes, profile order, sample counts, and
pinned Wago revision.
