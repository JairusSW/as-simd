# Three-byte UTF-8 store schedules

The grouped UTF-16 encoder checks that every lane encodes to three
UTF-8 bytes. Each group of eight lanes produces 24 bytes. The previous
grouped path writes two overlapping 16-byte vectors for each group.
The split-store candidate uses a 16-byte store and an 8-byte store.
The tiled candidate writes 48 bytes with three vector stores, using
one OR to assemble the middle vector from adjacent groups. Both
candidates write the original final four padding bytes at the end of
the run. Bounds and alias checks cover the entire read and write span.

The re-entry candidate lets the main loop resume the three-byte
schedule after a shorter character. It uses a packed integer lookahead
to screen short runs before processing groups with SIMD. The lookahead
runs within the checked span. The normal encoder handles the exit
group, malformed input, overlap, and potentially trapping spans.

## Reproduce

The build uses the pinned utf-as checkout and the existing
[simdutf addon](../../../utf-as-v-simdutf.md#reproduce-the-default-profiles).

```sh
export UTF_WASM_DIR=build/utf-bmp-stores
atock -t build -d 'as-simd: check BMP store layouts' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --bmp-stores
  node corpora/utf-as/native-simdutf/check-bmp.mjs --bmp-stores
  "$AS_SIMD_BUN" corpora/utf-as/native-simdutf/check-bmp.mjs --bmp-stores
  sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago" corpora/utf-as/threshold/wago.go
'
out="$UTF_WASM_DIR/results"
atock -t bench -d 'as-simd: BMP stores and re-entry' -e 4m -- env AS_SIMD_BUN="$(command -v bun)" \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago/wago" --encode-bmp-stores
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-bmp-stores
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-bmp-stores
```

`AS_SIMD_UTF_ENCODE_BMP=pair` selects two-vector groups, and
`AS_SIMD_UTF_ENCODE_BMP=quad` selects four. Set
`AS_SIMD_UTF_BMP_STORES=split`, `tile`, or `tile-resume` to select
the corresponding store experiment within a grouped profile.
