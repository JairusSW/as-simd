# Metering while quantizing PCM and luma

`pcmMeter` converts FP32 audio to signed PCM16 and returns peak magnitude
and the count with magnitude at least 32767. `lumaMeter` quantizes FP32
luma to bytes and returns the white-sample count and the sum modulo
2³². The AssemblyScript source uses separate counted SIMD loops
for the output and each statistic.

as-simd recognizes the different source and destination strides and
feeds the packed result directly to the reductions. The automatic
schedule keeps clipping predicates and sums in SIMD lanes across a batch
and transfers only the accumulated values. The `direct` profile instead
extracts a mask and counts it for each packed vector. The `pack` profile
groups mask extractions without accumulating counts over many vectors.
The `split` profile adds a second accumulator for integer extrema.

The fast loop checks the complete source and destination spans. It
allows in-place conversion and overlap where the compressed output
starts before the source. Other overlaps or invalid spans keep the
original loops and the same writes before a trap.

## Apple M4 Max results

Rates are input MiB/s for the 1 MiB audio-range fixture. Stock and
automatic rates come from the same paired runs. The other speedups are
from separate pairs with the same automatic build. The clamp-only
control applies integer narrowing fusion and leaves the statistics in
separate passes.

| Kernel | Engine | Stock SIMD | Automatic | vs. stock | vs. clamp-only | vs. direct GP counts | vs. handwritten |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| PCM16 meter | V8 | 13,369 | 39,735 | 2.97× | 2.15× | 1.53× | 1.75× |
| PCM16 meter | JavaScriptCore | 14,682 | 38,693 | 2.64× | 2.20× | 1.65× | 1.63× |
| PCM16 meter | Wago | 13,164 | 36,056 | 2.74× | 2.38× | 1.67× | 1.69× |
| Luma meter | V8 | 17,206 | 45,538 | 2.65× | 1.90× | 1.42× | 1.65× |
| Luma meter | JavaScriptCore | 20,203 | 41,503 | 2.05× | 1.70× | 1.47× | 1.43× |
| Luma meter | Wago | 21,944 | 42,031 | 1.92× | 1.44× | 1.13× | 1.11× |

Keeping counts in SIMD also beat grouped GP mask extraction on every
1 MiB pair, by 1.13–1.42×. Adding a second extrema accumulator gave
mixed results across sizes, so the default uses the existing peak
schedule. Batched counting and summation are both enabled in the
automatic build. The luma comparisons with direct and grouped GP
counting also include the difference in sum batching. The batch ran
on AC power with the shared host lock.
Host snapshots are included with the raw samples.

## Reproduce

```sh
sh corpora/map-fanout/packed-fingerprint.sh build meter
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed metering' -- \
  sh corpora/map-fanout/packed-fingerprint.sh measure meter
node corpora/map-fanout/report-packed-fingerprint.mjs --meter
```

The oracle checks complete output bytes, both returned statistics, and
the memory state on overlaps and partial traps. The input includes
binary32 NaNs, infinities, signed zeros, and ties. Tests include lengths
on both sides of a reduction batch boundary. Wago compares all
profiles on the same special-value fixture before measuring the
finite audio-range fixture.
The earlier ARM64 fingerprint modules rebuilt byte for byte, and the
x64-profile meter modules passed the same bit oracle on the ARM64 host.

The [ARM64 capture](packed-meter-arm64.tar.gz) contains the paired
samples at 1 KiB, 64 KiB, and 1 MiB, plus the Wasm modules and summary.
The report verifies input and module hashes, execution order, alignment,
sample counts, and the pinned Wago revision.
