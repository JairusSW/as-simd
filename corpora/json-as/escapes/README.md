# Packed JSON string escapes

## Automatic hexadecimal word fusion

Speed builds recognize four consecutive UTF-16 hexadecimal reads in
ordinary AssemblyScript functions. The transform follows named imports
to prove the scalar decoder only classifies ASCII hex and has no side
effects. Validation uses one 64-bit load and checks all four lanes in
general-purpose registers. Decoding also gathers the four nibbles.
Both preserve traps on unreadable spans, and the original paths handle
unmatched expressions.

Rates below are MiB/s of the 64 KiB UTF-16 input. Each rate is the
geometric mean of the median rates from opposite module orders. The
comparison uses as-simd revision `482a9013` as the control.

| Host | Runtime | Validate | Decode |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 2,871 → 6,073 (2.12×) | 2,903 → 4,570 (1.57×) |
| M4 Max | JavaScriptCore | 2,996 → 10,532 (3.52×) | 2,962 → 8,024 (2.71×) |
| M4 Max | Wago | 2,404 → 6,181 (2.57×) | 2,341 → 3,705 (1.58×) |
| Ryzen 5950X | V8 | 2,973 → 5,408 (1.82×) | 2,187 → 3,162 (1.45×) |
| Ryzen 5950X | JavaScriptCore | 2,808 → 5,185 (1.85×) | 2,422 → 3,156 (1.30×) |
| Ryzen 5950X | Wago | 1,884 → 2,587 (1.37×) | 1,027 → 2,515 (2.45×) |

Through the json-as cursor, Ryzen V8 validated the escape-heavy
fixture at 854 → 954 MiB/s (1.12×) and materialized it at 424 →
443 MiB/s (1.04×), counting UTF-8 source bytes in both cases.
On the M4 Max, the same fixture ran at 0.97–1.02× across V8 and
JavaScriptCore. The native x64 JavaScriptCore profile keeps hexadecimal
assignments in the original scalar code. The full rewrite ran at
0.91× for clean-string materialization in the first capture and 0.99×
in the repeat. The selected profile ran at 0.99× on that fixture.
Validation and direct returns use the packed form.

[Per-kernel rates](hex-quartets-results.jsonl) and
[raw samples, host snapshots and hashes](hex-quartets-samples.tar.gz).

Build the comparison with AssemblyScript 0.28.21 and a Wago checkout
containing `227dfd64`. Run these commands from the repository root on
each host.

```sh
atock -t build -- sh -ec '
  npm run build:transform
  sh corpora/json-as/escapes/build-hex-quartets.sh 482a9013
  sh corpora/json-as/digit-runs/build-wago.sh build/hex-quartets/wago-build
'
atock -t bench -d 'as-simd: hexadecimal word fusion' -e 2m -- \
  sh corpora/json-as/escapes/measure-hex-quartets.sh ./build/hex-quartets/wago-build/wago
node corpora/json-as/escapes/report-hex-quartets.mjs
```

For the json-as cursor comparison, use a sibling json-as checkout with
its dependencies, including xjb-as 1.0.0. Build these additional modules
before timing. The check extracts json-as revision `05a114f`.

```sh
atock -t test -- sh -ec '
  root=build/hex-quartets
  arch=$(node -p "process.arch")
  mkdir -p "$root/prior"
  git archive 482a9013 transform/lib transform/package.json assembly | tar -xf - -C "$root/prior"
  for engine in v8 jsc; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      AS_SIMD_JSON_ESCAPE_PRIOR_TRANSFORM="./$root/prior/transform" \
      AS_SIMD_JSON_ESCAPE_CHECK="$root/$arch/json-$engine" node corpora/json-as/escapes/check.mjs
  done
'
```

## Optional cursor scheduling

The optional schedules below were measured before automatic quartet fusion.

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

## Batched owned decoding

`AS_SIMD_JSON_ESCAPES=owned` enables a second schedule for materialized
strings. After the first escape, the decoder consumes adjacent escapes
directly, writes into scratch capacity that is already reserved, and
publishes the new scratch offset once for the run. The loop stops when
it encounters plain text, an invalid or incomplete escape, or a write
that would require growth. The original path handles those events.
The transform checks the scratch reservation code before eliding calls
to it. It limits the fast path to in-bounds input and scratch writes,
and only batches writes that stay behind or beyond unread input.

The owned fixture also checks aliasing in both directions, unusual
scratch offsets, and growth during a run.

On Apple M4 Max, batching improved owned decoding of the generated
adjacent-escape fixture from 320 to 2,243 MiB/s on V8 (7.06×) and from
305 to 2,368 MiB/s on JavaScriptCore (7.73×), compared with the first
packed schedule. The mixed text and Unicode-escape fixture improved
from 502 to 1,009 MiB/s on V8 (2.03×) and from 513 to 1,072 MiB/s on
JavaScriptCore (2.10×). The path fixture with short escapes regressed
to 0.92× on V8 and 0.98× on JavaScriptCore.

| Runtime | Classic owned parse vs first packed schedule | Classic owned parse vs upstream SIMD |
| --- | ---: | ---: |
| V8 | 0.996× | 0.994× |
| JavaScriptCore | 1.007× | 1.010× |
| Wago | 1.041× | 1.021× |

These are geometric means over the four minified Classic layouts.
On GSOC 2018, Wago owned parsing reached 2,312 MiB/s, up 9.7% from
the first packed schedule and 7.1% from upstream SIMD. The schedule
remains opt-in given the spread across inputs.
[Raw samples and per-layout rates](arm64-owned-samples.tar.gz).

```sh
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=escape-owned
export AS_SIMD_JSON_ESCAPE_CHECK=build/json-escape-owned-check
AS_SIMD_JSON_OWNED_CHECK=1 node corpora/json-as/escapes/check.mjs
AS_SIMD_FIRST_LANE_JOBS=3 sh corpora/json-as/first-lane/run.sh build
out=build/json-classic/string-escapes/results-owned
python3 ~/benchmark-lock.py --wait --owner 'as-simd: owned JSON escape throughput' -- \
  sh -ec '
    mkdir -p "$1"
    node corpora/json-as/escapes/measure.mjs "$AS_SIMD_JSON_ESCAPE_CHECK" 1 owned > "$1/paths-v8.jsonl"
    bun corpora/json-as/escapes/measure.mjs "$AS_SIMD_JSON_ESCAPE_CHECK" 1 owned > "$1/paths-jsc.jsonl"
    sh corpora/json-as/first-lane/run.sh measure "$1" "$2" "$3"
  ' sh "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```
