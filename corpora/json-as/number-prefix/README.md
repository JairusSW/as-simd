# Packed JSON number prefixes

The Classic cursor checks up to four UTF-16 units after a nonzero
leading digit, then calls `scanDigits` for longer runs. The `word`
schedule classifies that prefix in one GP word. The `peel` schedule
keeps the first ordered scalar check for one-digit integers and classifies
the remaining three units from a word that starts at the already loaded
unit. If either packed check finds a terminator, it computes the cursor and
recovers the terminator from that same word, so the shared fraction and
exponent logic receives the original inputs.

Each unit must lie between U+0030 and U+0039. Subtracting U+0030 and adding
six exposes the first out-of-range unit above its low nibble. A valid prefix
cannot carry or borrow into adjacent units. Only the earliest marked unit
is used. The packed path keeps the original load sequence near a page
boundary, where looking beyond a terminator could introduce a trap.

The experiment targets the SIMD cursor at json-as revisions `05a114f0`
and `4bbe5d86`. Try it with `AS_SIMD_JSON_NUMBER_PREFIX=word` or `peel`.
Both retain the existing as-simd long-run schedule. The default is
unchanged pending full-corpus measurements.

## Reproduce

Run from the as-simd checkout with a sibling json-as checkout. The
differential check compares scanner endpoints and traps against the
matched control, tests all UTF-16 values in each prefix position, and
checks JSON number syntax against JavaScript on complete arrays.

```sh
atock -t build -- sh -ec 'npm run build:transform && sh corpora/json-as/classic.sh prepare'
atock -t test -- node corpora/json-as/number-prefix/check.mjs
atock -t test -- env AS_SIMD_JSON_NUMBER_REVISION=4bbe5d86 node corpora/json-as/number-prefix/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=number-prefix
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-number-prefix/wago
results=build/json-classic/number-prefix/results
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/json-as/window-scan/wago.go "$revision"
atock -t build -- env AS_SIMD_FIRST_LANE_JOBS=5 sh corpora/json-as/first-lane/run.sh build
atock -t bench -d 'as-simd: Classic packed number prefix schedules' -e 20m -- \
  sh corpora/json-as/first-lane/run.sh measure "$results" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$results" "$revision" > "$results/summary.jsonl"
```
