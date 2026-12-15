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

The encoder can instead dispatch once at the start of a dense prefix,
leaving the ordinary mixed-width loop intact. A bounded probe
recognizes dense input at the start or after up to 16 ASCII units.
The prefix helper resumes on the ordinary loop's eight-unit boundary.
The public `UTF8.encodeUnsafe` also tries the prefix before its
dense-input scalar fallback in non-terminated WTF-8 mode.

## M4 Max results

The public `UTF8.encodeUnsafe` rates below are MiB/s of UTF-16 input.
V8 selects cold dispatch with exact tiles and JavaScriptCore selects
cold dispatch with overlapping pairs. The Wago rows use its previous
grouped default. See the [separate public fallback helper](bmp-wago-fallback.md)
for the later Wago profile.

| Runtime | Input | Stock utf-as | Previous as-simd | Selected as-simd | Native simdutf valid input |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dense three-byte BMP | 2,538 | 2,530 | 10,467 | 9,348 |
| V8 | Three-byte after short ASCII | 4,533 | 6,200 | 10,390 | 9,244 |
| JavaScriptCore | Dense three-byte BMP | 3,174 | 3,257 | 16,600 | 9,347 |
| JavaScriptCore | Three-byte after short ASCII | 4,962 | 6,871 | 16,085 | 8,963 |
| Wago | Dense three-byte BMP | 1,520 | 1,522 | 1,522 | |
| Wago | Three-byte after short ASCII | 2,833 | 4,722 | 4,722 | |

Against the previous public build, dense BMP gained **4.14× on V8**
and **5.10× on JavaScriptCore**. The heading fixture gained **1.68×**
and **2.34×**, respectively. The Wago cold tile candidate reached
**5,567 MiB/s** on dense BMP, with a 9.7% loss on Twitter JSON.
JavaScriptCore's selected schedule gained 7.5% on Chinese HTML and
lost 5.7% on the mixed BMP fixture. V8's other six fixture ratios
were between 0.99× and 1.02×.

The shipping ARM64 binaries matched the timed candidates. The public API
checks covered valid input, all three error modes, and NUL termination
on V8 and JavaScriptCore. The same output checks passed for AMD64-target
builds.
[Public API receipts, Wasm, and replay inputs](results/public-bmp-stores-arm64.tar.gz).

### Earlier direct transcoder comparison

Rates below measure the same store schedules through the low-level
transcoder, before the public scalar fallback was specialized.

| Runtime | Input | Stock utf-as | Previous as-simd | Selected as-simd | Native simdutf valid input |
| --- | --- | ---: | ---: | ---: | ---: |
| V8 | Dense three-byte BMP | 4,512 | 6,219 | 10,474 | 9,288 |
| V8 | Three-byte after short ASCII | 4,454 | 6,185 | 10,329 | 9,137 |
| JavaScriptCore | Dense three-byte BMP | 5,102 | 7,645 | 12,539 | 9,347 |
| JavaScriptCore | Three-byte after short ASCII | 5,123 | 7,645 | 12,480 | 9,295 |
| Wago | Dense three-byte BMP | 2,834 | 6,374 | 6,374 | |
| Wago | Three-byte after short ASCII | 2,820 | 4,790 | 4,790 | |

Both selected candidates improved the dense and short-heading inputs
in each process order. V8 reached 0.98–1.02× its previous default across
the six other fixtures when combining the two orders. Its Chinese HTML
comparison varied between 0.93× and 1.11× across orders. JavaScriptCore
reached 1.07× previous as-simd on Canada JSON and 1.05× on Chinese HTML,
with gains in both orders. Native simdutf remained ahead on Twitter JSON
and Chinese HTML.

Wago's four-vector tile reached 1.10× the default on dense BMP and
0.93× on supplementary text. In-loop re-entry raised heading rates
but lost throughput on mixed-width input on all three runtimes.
The selected dispatch paths passed exhaustive BMP, mixed-width,
malformed-input, overlap, and boundary checks.
[Timing receipts, modules, and runtime revisions](results/encode-bmp-stores-arm64.tar.gz).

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
`AS_SIMD_UTF_BMP_STORES=overlap` to restore the previous dispatch.
The explicit store modes are `split`, `tile`, `tile-resume`,
`cold-overlap`, and `cold-tile`.

Replay the archived comparisons without retiming:

```sh
export UTF_WASM_DIR=build/bmp-stores-replay
mkdir -p "$UTF_WASM_DIR"
tar -xzf corpora/utf-as/native-simdutf/results/public-bmp-stores-arm64.tar.gz -C "$UTF_WASM_DIR"
out="$UTF_WASM_DIR/results"
node corpora/utf-as/native-simdutf/report.mjs "$out" --encode-bmp-stores
node corpora/utf-as/native-simdutf/report-wago.mjs arm64 "$out" "$out" --encode-bmp-stores
```

Use `--bmp-stores --bmp-public` with the build command to compile the
public entry point. Run `check-bmp-public.mjs` for those modules.
The timing and replay flags are the same for both entry points.
