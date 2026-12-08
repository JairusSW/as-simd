# Fixed-width runs in the utf-as decoder

The installed utf-as decoder identifies UTF-8 continuation bytes in each
64-byte window. In a three-byte run it normally dispatches five separate
12-byte decodes. The opt-in transform uses that existing continuation
mask to combine those calls. It packs three code-point fields into each
32-bit lane, narrows pairs of groups together, and writes the same
40 bytes of UTF-16. The rest of the decoder keeps its normal dispatch.

The transform checks the pinned decoder and its dependencies, requires
private Wasm32 memory, and keeps the existing path for overlapping
source and destination spans or possible bounds traps. The packed path
preserves the pinned decoder's permissive behavior after its existing
malformed-byte check. It can also run alongside the supplementary-character
rule. The default ARM64 supplementary build remains byte-identical.

Set `AS_SIMD_UTF_FIXED_WIDTH=reload` to load five 12-byte groups
separately, or `AS_SIMD_UTF_FIXED_WIDTH=reuse` to form the groups from the
four vectors already loaded by the decoder. The measured automatic build
uses `reload` for x64 V8 and JavaScriptCore and `reuse` for x64 Wago.

## Throughput

These are MiB/s of UTF-8 input on the Ryzen 7 7800X3D. Each arrow compares
the prior transform and the automatic fixed-width build across both module
orders. The dense fixture repeats `世界漢字中文東京京都。`. The HTML workload
is a complete Chinese Wikipedia fixture from the utf-as benchmark corpus.

| Runtime | Dense three-byte text | Complete Chinese HTML |
| --- | ---: | ---: |
| V8 | 5,384 → 9,150 | 7,413 → 7,171 |
| JavaScriptCore | 5,892 → 7,269 | 7,433 → 6,762 |
| Wago | 4,172 → 8,244 | 5,175 → 4,982 |

The dense fixture reached 1.70× the previous transform on V8 and 1.98×
on Wago. JavaScriptCore reached 1.23×. The complete Chinese, English,
Japanese, and Russian HTML fixtures contain enough mixed-width text
to dilute that gain. Compared with the prior transform, the x64
JavaScriptCore builds were slower on all four complete HTML files.
The fixed-width rule stays opt-in.

The handwritten experiments also cover two-byte windows, an earlier
three-byte shape check, and grouped ASCII prefixes within mixed windows.
On Hub, grouping ASCII prefixes changed complete HTML throughput by
about −6% to +2% across the three engines. The exploratory M4 HTML trials
also showed variation between process orders. [M4 HTML samples](../../results/arm64-utf-fixed-node-reload-wiki-forward.jsonl),
[V8 dense text](../../results/hub-utf-fixed-node-auto-text-forward.jsonl),
[JavaScriptCore dense text](../../results/hub-utf-fixed-bun-auto-text-forward.jsonl),
[Wago dense text](../../results/hub-utf-fixed-wago-forward.jsonl),
[V8 HTML](../../results/hub-utf-fixed-node-auto-wiki-forward.jsonl),
[JavaScriptCore HTML](../../results/hub-utf-fixed-bun-auto-wiki-forward.jsonl),
[Wago HTML](../../results/hub-utf-fixed-wago-plain-wiki-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20 and utf-as revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Locate the HTML fixtures
under `assembly/__benches__/fixtures/simdutf` in the sibling utf-as checkout.
The reporter verifies each fixture and Wasm digest against the captured
measurements. Build the [Wago UTF runner](../threshold#reproduce) against
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs x64 "$engine"
done
node corpora/utf-as/widen-loads/check-prefix-shape.mjs ../utf-as
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
json=../json-as/assembly/__benches__/payloads
out=build/utf-fixed-width/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 fixed-width runs' -- \
  sh corpora/utf-as/fixed-width/measure.sh x64 "$json" "$out" "$WAGO_RUNNER" plain three reload auto
python3 ~/benchmark-lock.py --wait --owner 'as-simd: complete multilingual HTML' -- \
  sh corpora/utf-as/fixed-width/wiki.sh x64 "$wiki" "$out" "$WAGO_RUNNER" plain three reload auto
node corpora/utf-as/fixed-width/report.mjs x64 text "$json" "$out" '' plain three reload auto
node corpora/utf-as/fixed-width/report.mjs x64 wiki "$wiki" "$out" '' plain three reload auto
```

To verify the committed samples, use `corpora/results hub-utf-fixed-` in
place of `"$out" ''`. The build compares every three-byte code point with
Node, tests mixed prefixes, and compares the previous decoder's
observable output before overlap and bounds errors.

The exploratory M4 receipts can be verified with the ARM64 builds and
`report.mjs arm64 wiki`, the fixture directory, and
`corpora/results arm64-utf-fixed- plain three reload three-two early-three`.
