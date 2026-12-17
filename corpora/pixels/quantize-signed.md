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

## Packing signed mantissas

For nearest-even quantization, adding `1.5 × 2²³` puts every in-range
result in the unit-spaced part of binary32. The bias is even and its
low 16 bits are zero. After rounding, the low bits encode the signed
sample in two's complement. A shuffle gathers the bytes or halfwords
without a float-to-integer conversion.

The integer-clamp variant adds the bias before clipping. Both clipping
rails have positive FP32 encodings, so a signed integer comparison
orders them correctly against all finite values and infinities. An
ordered self-comparison clears the output bits for NaNs. The other
standard-SIMD variant clips in floating point before adding the bias.
The Relaxed SIMD variant clips and clears NaNs before converting, so
its conversion always receives a finite value within range.

AMD64 Wago selects integer-clamp packing for nearest-even byte output.
These results cover both input fixtures and both alignments at 1 MiB.
The MiB/s column uses the aligned normalized fixture, paired with stock
SIMD.

| Kernel | MiB/s | vs. stock SIMD | vs. prior transform | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: |
| Signed image bytes | 19,926 | 3.16–3.23× | 1.22–1.25× | 1.23–1.27× |
| PCM8 | 22,876 | 3.27–3.45× | 1.24–1.31× | 1.25–1.34× |

Wago keeps the prior PCM16 schedule. Ryzen JavaScriptCore's
integer-clamp PCM16 experiment reached 1.03–1.07× the prior transform
across sizes and fixtures. It remains opt-in. The ARM64 candidates
trailed the prior transform across the measured kernels and placements.
The [signed packing capture](quantize-signed-pack-results.tar.gz)
contains the exact modules, input hashes, and raw paired samples for
Ryzen 5950X and M4 Max. All eight reports replay against the saved
hashes.

Set `AS_SIMD_SIGNED_FLOAT_PACK` to `bits`, `int-clamp`, or `relaxed`
to select a layout, or `0` to keep the previous profile. The default
profile check compares each exported function with its measured code
and verifies the selection with Relaxed SIMD disabled.

```sh
arch=x64
export AS_SIMD_QUANTIZE_PACK_SIGNED=1
atock -t build -- npm run build:transform
atock -t test -- sh corpora/pixels/quantize-pack.sh build "$arch"
atock -t test -- sh corpora/pixels/quantize-pack.sh verify-profile "$arch"
atock -t test -- sh corpora/pixels/quantize-pack.sh check-signed-pseudo "$arch"
atock -t bench -d 'as-simd: signed PCM and image quantization' -- \
  sh corpora/pixels/quantize-pack.sh measure "$arch"
node corpora/pixels/quantize-pack-report.mjs "build/quantize-signed-pack/$arch" normalized 0
```

On Ryzen, the benchmark ran on logical CPU 2. Use `arm64` on the Mac.
To replay a saved report, extract the archive and copy `normalized.bin`,
`audio.bin`, and `special.bin` from a local build into the capture
directory. Verify `INPUT-SHA256SUMS`, then pass that directory to the
report command. The pseudo-clamp test covers NaNs mapped to the lower
byte rail or upper PCM16 rail and checks neighboring values at signed
half-integer boundaries.
