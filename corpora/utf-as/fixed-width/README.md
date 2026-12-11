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

## Two-byte runs

Use `AS_SIMD_UTF_FIXED_WIDTH=two` to combine the three direct decodes in
an alternating continuation window. The decoder still handles the last
group through its table. The `two-mixed` schedule decodes the third vector
with two GP words using packed shifts and masks.

The `two-window` schedule recognizes the full two-byte shape before
gathering the continuation mask. It checks the live table row for the
tail and writes all 64 bytes, including the last four scratch bytes.
The source and destination cursors advance by 60 bytes. Bounds, overlap,
and lookup-table guards keep the normal decoder for other cases.
`two-window-mixed` uses GP arithmetic for the third vector.

MiB/s of input on M4 Max for the dense Cyrillic fixture. The handwritten
version combines the three direct calls and keeps the ordinary tail.
Each JavaScript rate uses a separate comparison with the current
transform and combines medians from both orders. Wago uses one shared
process per order.

| Runtime | Plain SIMD | Handwritten grouping | Prior transform | Whole-window SIMD | Whole-window SIMD + GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 8,154 | 12,127 | 7,785 | 15,401 | 14,596 |
| JavaScriptCore | 9,269 | 11,932 | 8,744 | 19,738 | 18,842 |
| Wago | 4,812 | 6,989 | 5,044 | 10,720 | 9,512 |

The M4 ran on battery. Complete Russian HTML in the same batch measured
4,222 → 4,462 MiB/s on V8, 4,161 → 3,481 on JavaScriptCore, and
3,034 → 2,872 on Wago.
[M4 paired samples](two-results/arm64).

MiB/s for the same Cyrillic fixture on Hub's Ryzen 7 7800X3D.

| Runtime | Plain SIMD | Handwritten grouping | Prior transform | Whole-window SIMD | Whole-window SIMD + GP |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 5,738 | 7,327 | 6,407 | 11,530 | 10,546 |
| JavaScriptCore | 6,458 | 5,789 | 6,630 | 10,321 | 9,801 |
| Wago | 5,342 | 6,777 | 5,152 | 9,005 | 7,744 |

An instrumented decoder took the whole-window path 648 times on 38,912
bytes of dense Cyrillic. It took the path zero times on the four HTML
documents and three JSON documents. The two-byte schedules remain opt-in.
[Ryzen paired samples](two-results/x64).

The `two-window-probe` repeat checks the first four pairs together in a
GP word before testing the whole window. On dense Cyrillic it was 4–7%
slower than the one-byte check on M4 and 1–4% slower on Ryzen. In the
repeat Russian HTML comparison on JavaScriptCore, the probe reached
4,034 MiB/s against 3,933 for the control on M4, and 3,514 against 4,116
on Ryzen. The M4 repeat recorded concurrent virtualization and indexing.
[Repeat samples](two-follow).

Build the same modules from the pinned sources below. The two-byte
correctness check exhausts valid code points in this width and compares
the normal decoder's partial writes, lookup mutations and bounds traps.

```sh
npm run build:transform
arch=arm64
for engine in v8 jsc wago; do
  node corpora/utf-as/fixed-width/build.mjs "$arch" "$engine" \
    plain two-control two-hand two two-mixed two-window two-window-mixed
done
node corpora/utf-as/fixed-width/build.mjs "$arch" v8 two-test
wiki=../utf-as/assembly/__benches__/fixtures/simdutf
json=../json-as/assembly/__benches__/payloads
out=build/utf-fixed-width/two-results/$arch
python3 ~/benchmark-lock.py --wait --owner as-simd-two-byte-utf -- \
  sh corpora/utf-as/fixed-width/measure-two.sh "$arch" "$json" "$wiki" "$out" "$WAGO_RUNNER"
UTF_FIXED_BASELINE=two-control node corpora/utf-as/fixed-width/report.mjs \
  "$arch" text "$json" "$out" '' plain two-hand two two-mixed two-window two-window-mixed
```

For the complete documents, use `files "$json"` or `wiki "$wiki"` in
place of `text "$json"`. Use `arch=x64` on Hub.
To reproduce the repeat, build `two-window-probe` on each engine and pass
`two-window two-window-probe` after the runner path. Use the same two
profile names at the end of the report command.

```sh
node corpora/utf-as/fixed-width/count-windows.mjs \
  build/utf-fixed-width/arm64-v8/two-window.wasm "$json" "$wiki"
```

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
