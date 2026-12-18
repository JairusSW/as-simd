# Packed JSON number prefixes

The Classic cursor checks up to four UTF-16 units after a nonzero
leading digit, then calls `scanDigits` for longer runs. The `word`
schedule classifies that prefix in one GP word. The `peel` schedule
keeps the first ordered scalar check for one-digit integers and classifies
the next three units, ignoring the final lane of the packed word. If the
first load was already scheduled outside the four checks, both modes
keep that read and its scalar check. If either packed check finds a terminator, it computes the cursor and
recovers the terminator from that same word, so the shared fraction and
exponent logic receives the original inputs.

Each unit must lie between U+0030 and U+0039. Subtracting U+0030 and adding
six exposes the first out-of-range unit above its low nibble. A valid prefix
cannot carry or borrow into adjacent units. Only the earliest marked unit
is used. The packed path keeps the original load sequence near a page
boundary, where looking beyond a terminator could introduce a trap.

The transform recognizes the four advancing loads and unsigned range
tests after inlining. It supports arbitrary contiguous ranges of up to 16
halfword values, including a two-unit load for the last two tests. Both
modes preserve the cursor, the last code unit, and the saved pair on every
exit. The same rule works in SIMD-free builds with private Wasm32 memory.

The json-as cursor at revisions `05a114f0` and `4bbe5d86` exercises the
decimal range. Try either schedule with
`AS_SIMD_JSON_NUMBER_PREFIX=word` or `peel`. The long-run scanner and
fraction and exponent handling use the existing code.

## Historical Classic results on M4 Max

The original source-matched implementation passed the output checks for
all 16 layouts on V8, JavaScriptCore, and Wago.
These geometric means compare each schedule with its matched as-simd
control across the full layouts and both module orders.

| Runtime | Word parse | Word validate | Peel parse | Peel validate |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.984× | 0.969× | 1.000× | 0.962× |
| JavaScriptCore | 0.978× | 0.961× | 0.999× | 0.942× |
| Wago | 1.033× | 0.961× | 1.000× | 0.914× |

V8 pretty GitHub Events validation rose from 1,097 to 1,333 MiB/s
with the word schedule. Minified Canada validation fell from 2,202
to 1,651 MiB/s on V8 and from 1,992 to 1,503 MiB/s on Wago.
Both schedules remain opt-in. The capture ran on AC power with
background virtualization. Wago used alternate code generation.
[Raw timings and verified per-layout rates at 048b38cb](arm64.tar.gz).

## Structural matcher comparison

Canada minified, Twitter minified, and GitHub Events pretty-printed were
built with AssemblyScript 0.28.21. The comparison rebuilt the handwritten
schedule from `cbd8dd00` and used the same control modules in both captures.
The figures below are geometric means of the structural schedules divided
by their common as-simd control on M4 Max.

| Runtime | Word parse | Word validate | Peel parse | Peel validate |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.024× | 0.895× | 0.980× | 0.898× |
| JavaScriptCore | 0.986× | 0.938× | 0.994× | 0.917× |
| Wago | 1.006× | 0.912× | 1.011× | 0.882× |

All six parse and six validation averages were within 3% of their
respective handwritten schedules. Both modes remain opt-in.
[Paired ARM64 measurements](arm64-structural.tar.gz).

The same three layouts on the Ryzen 9 5950X guest gave the following
ratios against the as-simd control.

| Runtime | Word parse | Word validate | Peel parse | Peel validate |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.994× | 0.955× | 1.011× | 0.952× |
| JavaScriptCore | 0.868× | 0.971× | 1.032× | 0.951× |
| Wago | 1.018× | 0.981× | 1.018× | 0.970× |

The structural schedules raised Wago validation throughput by 5.3%
for `word` and 7.1% for `peel` versus their respective handwritten
schedules. JavaScriptCore's `word` parse average was 25.5% lower than
handwritten. GitHub Events in particular varied substantially between
execution orders, so these results support keeping both modes opt-in.
[Paired AMD64 measurements](x64-structural.tar.gz).

## Reproduce

Run from the as-simd checkout with a sibling json-as checkout. For the
three-layout comparison, keep those entries in the prepared
`bench/simdjson/workloads.json`, build the three named models, and repeat
with the transform at `cbd8dd00` for the handwritten profiles. The
differential check compares scanner endpoints and traps against the
matched control, tests all UTF-16 values in each prefix position, and
checks JSON number syntax against JavaScript on complete arrays. The
standalone halfword fixture checks a non-decimal range, both read forms,
live pair values, and traps without requiring json-as.

```sh
atock -t build -- sh -ec 'npm run build:transform && sh corpora/json-as/classic.sh prepare'
atock -t test -- node corpora/json-as/number-prefix/check-range-prefix.mjs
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
