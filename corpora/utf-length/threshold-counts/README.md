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
