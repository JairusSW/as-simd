# Packed JSON string escapes

The optional `AS_SIMD_JSON_ESCAPES=1` transform specializes the json-as
UTF-16 cursor. The scanner still uses SIMD for clean spans. Escape
handling uses one 64-bit load to classify the four hex digits in a
Unicode escape. Packed subtraction finds ASCII digit and letter lanes,
then a multiply gathers the four decoded nibbles. A perfect hash over
the eight short escapes selects both the original code unit and its
decoded value. Comparing the original code unit prevents any invalid
UTF-16 unit from passing through a hash collision.

The owned cursor reuses the first backslash it already found. The
discard cursor can consume runs of successive short escapes with
32-bit loads. Both scan changes require a span that fits in memory.
The table-based scanner keeps its original search after each escape.
The transform matches the upstream functions and only runs on private
wasm32 memory with SIMD enabled.

The test checks every short-escape input, every Unicode escape value,
and all 65,536 replacement code units in each of the four hex
positions. It checks unaligned input, truncated escape sequences,
string materialization, and traps at the end of memory.

## Measured on Apple M4 Max

Validation on the generated Unicode-escape fixture improved 1.57×
on V8 (852 to 1,341 MiB/s) and 1.59× on JavaScriptCore (892 to
1,418 MiB/s). The same fixture's owned decode changed by 0.6% and
3.2%, respectively. Validation on the short-escape path fixture
regressed to 0.97× on V8 and 0.93× on JavaScriptCore.

On the minified GSOC 2018 typed model, validation reached 7,388 MiB/s
on V8, 7,714 MiB/s on JavaScriptCore, and 6,223 MiB/s on Wago. That is
1.11×, 1.10×, and 1.05× the corresponding as-simd controls. Wago's
upstream SIMD build reached 5,774 MiB/s for that model.

| Runtime | Validate vs as-simd control | Owned parse vs as-simd control |
| --- | ---: | ---: |
| V8 | 1.051× | 0.994× |
| JavaScriptCore | 1.042× | 1.014× |
| Wago | 1.023× | 0.980× |

The table gives geometric means across four minified Classic layouts,
with both execution orders for each comparison. The schedule remains
opt-in given the mixed results for owned parsing and short escapes.
The host was on AC power with a background VM. Wago used the pinned
revision and code-generation options below.
[Raw samples and per-layout rates](arm64-samples.tar.gz).

## Reproduction

Prepare the [Classic source and typed fixtures](../classic#reproduction).
The commands below compare plain upstream SIMD with the matching
as-simd control and the packed escape schedule for GitHub Events,
GSOC 2018, Poet, and Twitter. All rates count UTF-8 source bytes.

```sh
npm run build:transform
node corpora/json-as/escapes/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=escape
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-escapes-wago
out=build/json-classic/string-escapes/results
sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/json-as/window-scan/wago.go "$revision"
AS_SIMD_FIRST_LANE_JOBS=3 sh corpora/json-as/first-lane/run.sh build
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON escape throughput' -- \
  sh -ec '
    mkdir -p "$1"
    node corpora/json-as/escapes/measure.mjs > "$1/paths-v8.jsonl"
    bun corpora/json-as/escapes/measure.mjs > "$1/paths-jsc.jsonl"
    sh corpora/json-as/first-lane/run.sh measure "$1" "$2" "$3"
  ' sh "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```
