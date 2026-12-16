# Packed unsigned threshold counts in utf-as

The unmodified utf-as UTF-16 sizing loop counts how many code units need
at least two UTF-8 bytes and how many need three. It compares unsigned
halfwords against 128 and 2,048, takes two masks, and counts their bits.
The generic transform can represent each power-of-two cutoff as a byte
sign bit. It shifts or clamps the unsigned inputs before narrowing and
counts both predicates together. Surrogate validation and the scalar
fallback retain their original control flow.

`AS_SIMD_NARROW_THRESHOLD_COUNTS=narrow` counts one byte-lane bitmask.
`AS_SIMD_NARROW_THRESHOLD_COUNTS=mixed` extracts two packed words and
combines their sign bits before an integer popcount. The handwritten
profile applies the first schedule to the same upstream source. The
control and candidate profiles disable the existing whole-function sizing
specialization to isolate the reduction. A separate `default` profile
records the shipped transform for comparison.

The automatic narrow schedule emitted byte-identical Wasm to the
handwritten narrow version compiled through the same transform on all
six engine and architecture combinations. The build checks that equality
and runs the UTF-16 length oracle, including malformed surrogate pairs and
out-of-bounds inputs.

## M4 Max

For the multilingual BMP fixture, rates are MiB/s of UTF-16 input.
Parentheses show the speedup against the generic control in the matching
pair. The shipped whole-function specialization is measured separately.

| Engine | Packed SIMD reduction | Packed integer reduction | Shipped transform |
| --- | ---: | ---: | ---: |
| V8 | 11,720 (1.15×) | 14,008 (1.43×) | 27,421 (2.68×) |
| JavaScriptCore | 9,932 (1.20×) | 13,069 (1.59×) | 33,153 (4.01×) |
| Wago | 13,585 (1.72×) | 10,433 (1.32×) | 16,601 (2.10×) |

The faster reduction also improved the supplementary fixture by
1.28× on V8, 1.38× on JavaScriptCore, and 1.42× on Wago.
Canada and Twitter stayed within 3% of the generic control.
[M4 samples and manifest](results/arm64.tar.gz).

## Ryzen 9 5950X

| Engine | Packed SIMD reduction | Packed integer reduction | Shipped transform |
| --- | ---: | ---: | ---: |
| V8 | 15,092 (1.01×) | 9,754 (0.65×) | 15,081 (1.02×) |
| JavaScriptCore | 15,067 (0.97×) | 9,945 (0.64×) | 16,050 (1.00×) |
| Wago | 8,610 (1.04×) | 5,981 (0.72×) | 8,349 (1.00×) |

The units, inputs, and comparisons match the M4 table. Packed SIMD
improved supplementary sizing on Wago by 1.09×. Packed integer
reduction slowed the supplementary fixture on all three engines.
The generic rule remains opt-in.
[Ryzen samples and manifest](results/x64.tar.gz).

## Reproduce

The build reads utf-as at `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`.
Generate Canada and Twitter inputs from json-as at
`4bbe5d86a339419289c652954e5c192b98e537f6`. The four other fixtures
are generated from fixed strings.

```sh
arch=arm64                    # x64 on Ryzen
out="build/utf-threshold-counts/$arch"
atock -t build -- npm run build:transform
atock -t build -- node corpora/utf-length/threshold-counts/build.mjs "$arch" "$out"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go
node corpora/utf-length/groups/fixtures.mjs "$out/input" ../json-as/assembly/__benches__/payloads
atock -t bench -d 'as-simd: UTF-16 threshold reducers' -e 2m -- \
  sh corpora/utf-length/threshold-counts/measure.sh "$out" "$out/input"
node corpora/utf-length/threshold-counts/report.mjs "$arch" "$out" "$out/input"
```
