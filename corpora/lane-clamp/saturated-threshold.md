# Saturating offsets followed by a threshold

A saturated addition or subtraction only changes how values outside the lane
range are represented. For an interior threshold, the transform can move the
offset to the threshold and compare the input directly. For example, brightening
an unsigned pixel by 24 and testing whether the result exceeds 200 is equivalent
to testing whether the original pixel exceeds 176.

The rule handles ordered comparisons over signed and unsigned byte and halfword
lanes. It follows chains of constant saturating offsets while each translated
threshold still splits its lane range. It preserves the original load and store
order. A comparison that saturates to a constant keeps its ordinary lowering.

The fixture covers highlight and shadow masks and two signed PCM gates.
Both optimized modules match their handwritten cutoff versions byte for byte
in each engine profile. The correctness runner exhausts the input lane encodings
and checks exact in-place and shifted overlap and the completed prefix after
an input trap. The Wago runner checks output bytes before measuring.

## Throughput on ARM64

Rates are input MiB/s at 1 MiB on an Apple M4 Max. The native pairs compare
plain AssemblyScript SIMD with the full transform. In the SIMD-free pairs,
the threshold rule is the only setting changed. Each comparison uses both
module orders, with 8 MiB of source per round. Wago rotates all variants
together. The machine used AC power and had background VM and CPU activity.

| Engine | Kernel | Plain SIMD → as-simd native | Gain | SWAR control → as-simd SWAR | Gain |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Highlight mask | 39,675 → 55,339 | 1.39× | 81 → 14,843 | 182.97× |
| V8 | Shadow mask | 52,603 → 56,706 | 1.08× | 6,972 → 14,716 | 2.11× |
| V8 | PCM gate | 39,300 → 57,151 | 1.45× | 7,862 → 14,787 | 1.88× |
| V8 | PCM floor | 44,414 → 56,958 | 1.28× | 7,228 → 14,693 | 2.03× |
| JavaScriptCore | Highlight mask | 51,148 → 51,234 | 1.00× | 97 → 8,766 | 90.36× |
| JavaScriptCore | Shadow mask | 52,017 → 59,705 | 1.15× | 8,405 → 18,371 | 2.19× |
| JavaScriptCore | PCM gate | 52,579 → 59,893 | 1.14× | 8,522 → 8,294 | 0.97× |
| JavaScriptCore | PCM floor | 52,422 → 60,189 | 1.15× | 8,028 → 8,549 | 1.06× |
| Wago | Highlight mask | 24,774 → 39,290 | 1.59× | 63 → 11,491 | 181.78× |
| Wago | Shadow mask | 25,974 → 42,314 | 1.63× | 5,331 → 11,525 | 2.16× |
| Wago | PCM gate | 25,727 → 41,848 | 1.63× | 6,791 → 11,221 | 1.65× |
| Wago | PCM floor | 25,735 → 41,972 | 1.63× | 6,123 → 11,830 | 1.93× |

The previous SIMD-free highlight loop allocates temporary vector objects
for its two saturation stages. Folding the stages into a cutoff enables a
packed-word loop. All four optimized SWAR kernels remain below plain SIMD
throughput at 1 MiB. The [raw samples and build hashes](saturated-threshold-arm64.tar.gz)
also cover 64 KiB.

The [render-and-meter corpus](threshold-meter.md) uses the same cutoff
translation for a separate scan over rendered output, including equality
to the clipping rails.

The [saturating render corpus](saturated-bias.md) collapses successive
offsets when the rendered values are required.

## Reproduce

Use AssemblyScript 0.28.20 and the local Wago checkout containing the pinned
revision recorded in the script.

```sh
npm run build:transform
sh corpora/lane-clamp/saturated-threshold.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: saturated threshold timing' -- \
  sh corpora/lane-clamp/saturated-threshold.sh measure
node corpora/lane-clamp/report-saturated-threshold.mjs
```

Set `AS_SIMD_SATURATED_THRESHOLD=0` to disable the rule. To replay the
archived timings, extract the archive into `build/saturated-threshold` after
building and run the reporter. It matches each receipt to the input and module
hashes before calculating throughput.
