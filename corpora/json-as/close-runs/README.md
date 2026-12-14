# Adjacent JSON closing tokens

The json-as discard walker normally returns to token dispatch after
each `}` or `]`. The `run` schedule closes adjacent parents in a tight
loop. The `word` schedule first tries four closers together by widening
and reversing the three saved parent kinds in a GP word. This check
requires an in-bounds input span. Both schedules use the existing
scratch stack, nesting limit, and separator handling.

The rule matches the pinned Classic cursor and json-as main
`4bbe5d86` by their parsed function bodies. It targets the SIMD walker's
32-bit run specializations. The 64-bit run specialization's compact
sibling shortcuts stay intact. The Classic comparison uses strict validation.

The differential check covers nested arrays and objects through the
depth limit, truncated spans, mismatched closers, trailing tokens, and
input that overlaps the stack. It compares the return value, WebAssembly
traps, and the bytes left in stack memory against the stock walker.

## Classic measurements

All 16 layouts passed the model and serialized output checks on V8,
JavaScriptCore, and Wago. The table gives geometric mean throughput
ratios against the preceding as-simd profile on M4 Max, using both
module orders. The host was on AC with background VM activity.

| Runtime | Run parse | Run validate | Word parse | Word validate |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.000× | 0.994× | 0.983× | 0.966× |
| JavaScriptCore | 0.997× | 0.984× | 0.993× | 0.976× |
| Wago | 0.997× | 0.989× | 0.994× | 0.968× |

Minified CITM has 10,266 closing tokens immediately following another
closer, yet the plain run schedule changed validation throughput there
by only +0.2% on V8, −2.2% on JavaScriptCore, and −1.2% on Wago. The
packed four-token schedule lost 10–11% on minified Lottie validation
on V8 and Wago. Both schedules stay opt-in via
`AS_SIMD_JSON_CLOSE_RUNS=run` or `word`.
[Raw samples, module hashes, and per-layout rates](arm64.tar.gz).

## Reproduce

Prepare the [Classic source and typed fixtures](../classic#reproduction)
before running the full model comparison. Use the alternate Wago code
generation settings to cover all 16 layouts.

```sh
npm run build:transform
node corpora/json-as/close-runs/check.mjs
AS_SIMD_JSON_CLOSE_REVISION=4bbe5d86 node corpora/json-as/close-runs/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=closes
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
rev=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner=build/json-close-runs/wago
out=build/json-classic/close-runs/results
sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/json-as/window-scan/wago.go "$rev"
python3 ~/benchmark-lock.py --wait --planned-minutes 22 --owner 'as-simd: Classic JSON closing runs' -- sh -eu -c '
  AS_SIMD_FIRST_LANE_JOBS=4 sh corpora/json-as/first-lane/run.sh build
  sh corpora/json-as/first-lane/run.sh measure "$1" "$2" "$3"
' sh "$out" "$runner/wago" "$rev"
node corpora/json-as/first-lane/report.mjs "$out" "$rev"
```
