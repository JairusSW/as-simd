# Native SIMD signed PCM and image quantization

Signed integer narrowing already clamps to `[-128, 127]` for bytes and
`[-32768, 32767]` for words. as-simd removes an explicit matching FP32
clamp before signed saturating conversion. Either endpoint can be
removed independently. The transform preserves nearest-even rounding,
and signed conversion continues to map NaN to zero. It keeps unsigned
intermediate converts or narrows when their zero-clamping behavior is
observable. [WebAssembly numerical semantics](https://webassembly.github.io/spec/core/exec/numerics.html#op-trunc-sat-s)

## Apple M4 Max

Rates are input MiB/s for 1 MiB. The signed image kernel uses normalized
FP32 components, and the audio kernels use a seeded FP32 signal that
crosses both full-scale clipping thresholds. The stock and automatic
columns use the same paired runs. The handwritten comparison uses
source that already leaves clipping to the final integer narrow.

| Kernel | Engine | Stock SIMD | Automatic | Speedup | Automatic / handwritten |
| --- | --- | ---: | ---: | ---: | ---: |
| Signed image bytes | V8 | 21,381 | 44,548 | 2.08× | 1.36× |
| Signed image bytes | JavaScriptCore | 31,698 | 42,947 | 1.35× | 1.02× |
| Signed image bytes | Wago | 29,335 | 40,352 | 1.38× | 1.11× |
| PCM8 | V8 | 25,690 | 53,964 | 2.10× | 1.22× |
| PCM8 | JavaScriptCore | 37,224 | 53,424 | 1.44× | 0.98× |
| PCM8 | Wago | 32,362 | 42,251 | 1.31× | 1.07× |
| PCM16 | V8 | 26,975 | 48,049 | 1.78× | 1.02× |
| PCM16 | JavaScriptCore | 40,825 | 60,454 | 1.48× | 1.00× |
| PCM16 | Wago | 29,311 | 36,634 | 1.25× | 1.00× |

Against as-simd with only clamp fusion disabled, the three cases improved
by 1.30–1.79× on V8, 1.32–1.49× on JavaScriptCore, and 1.17–1.26× on Wago.
The automatic build also hoists the image scale and offset out of the loop.
The host used AC power, with virtualization and indexing recorded in
the JavaScript samples.

## Reproduce

```sh
sh corpora/pixels/quantize.sh build signed
python3 ~/benchmark-lock.py --wait --owner 'as-simd: signed SIMD quantization' -- sh corpora/pixels/quantize.sh measure signed
node corpora/pixels/quantize-report.mjs --signed
```

The oracle checks raw FP32 edge patterns, positive and negative ties,
overlapping buffers, and partial traps. Wago checks the special-value
fixture against stock SIMD before timing the finite fixtures. The byte
paths consume groups of four vectors, and PCM16 consumes groups of two.
The [raw ARM64 capture](quantize-signed-arm64.tar.gz) includes the Wasm
modules and paired results at 64 KiB and 1 MiB.
