# Dense three-byte UTF-8 through Wago's public encoder

The ARM64 Wago profile tries a grouped BMP prefix at the scalar fallback
of `UTF8.encodeUnsafe` for non-terminated WTF-8 input. A bounds and
overlap check precedes the packed writes. The original scalar code
handles the remainder, including unpaired surrogates.

The ordinary SIMD loop and public fallback use separate BMP helpers.
Sharing the helper changed the compiler's inlining decisions for the
ordinary transcoder and slowed Twitter JSON and Chinese HTML. With the
separate helper, the public encoder and all four ordinary callees match
the previous build after normalizing function indices. The isolated
helper leaves one extra group for the scalar tail to keep identical
function folding from merging the helpers.

## M4 Max results

Rates are UTF-16 input MiB/s, with the two module orders combined
geometrically. The previous and selected profiles run the public
`UTF8.encodeUnsafe` call on the same pinned Wago revision.

| Input | Previous default | Shared helper | Separate helper | vs previous |
| --- | ---: | ---: | ---: | ---: |
| ASCII | 33,365 | 30,446 | 32,251 | 0.97× |
| Supplementary | 7,156 | 7,094 | 7,208 | 1.01× |
| Canada JSON | 48,117 | 41,520 | 47,290 | 0.98× |
| Twitter JSON | 17,231 | 14,314 | 17,276 | 1.00× |
| Chinese HTML | 14,691 | 12,704 | 14,692 | 1.00× |
| Dense three-byte BMP | 1,526 | 5,586 | 5,574 | 3.65× |
| Three-byte after short ASCII | 4,687 | 3,584 | 4,662 | 0.99× |
| Mixed BMP widths | 1,618 | 1,612 | 1,654 | 1.02× |

Dense BMP gains were 3.65× and 3.66× in the two orders. Twitter JSON
matched within 0.3% in each order. ASCII measured 1.00× in the forward
order and 0.94× in reverse. Canada JSON measured 1.00× and 0.97×.
The source-unchanged stock utf-as build reached 1,525 MiB/s on dense BMP.
[Timing receipts, Wasm, and runtime revisions](results/wago-isolated-bmp-arm64.tar.gz).

## Reproduce

```sh
export UTF_WASM_DIR=build/utf-bmp-probe-isolated
atock -t build -d 'as-simd: check Wago public BMP fallback' -- env AS_SIMD_BUN="$(command -v bun)" sh -eu -c '
  npm run build:transform
  node corpora/utf-as/native-simdutf/build-bmp.mjs arm64 --bmp-isolated-tail --bmp-public
  node corpora/utf-as/native-simdutf/check-bmp-public.mjs --bmp-isolated-tail
  "$AS_SIMD_BUN" corpora/utf-as/native-simdutf/check-bmp-public.mjs --bmp-isolated-tail
  node corpora/utf-as/native-simdutf/check-bmp-public-shape.mjs bmp-store-selected-wago
  sh corpora/json-as/digit-runs/build-wago.sh "$UTF_WASM_DIR/wago" corpora/utf-as/threshold/wago.go
'
out="$UTF_WASM_DIR/results"
atock -t bench -d 'as-simd: Wago public BMP fallback' -e 3m -- env AS_SIMD_BUN="$(command -v bun)" \
  sh corpora/utf-as/native-simdutf/measure-bmp.sh "$out" "$UTF_WASM_DIR/wago/wago" --encode-bmp-isolated-tail
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-bmp-isolated-tail
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-bmp-isolated-tail
```

For replay, extract the archive and set `UTF_WASM_DIR` to the
extracted directory before running the report commands. Set
`AS_SIMD_UTF_BMP_STORES=overlap` for the previous default, or
`public-tail-isolated` to request this experimental profile explicitly.
