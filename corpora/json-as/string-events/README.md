# Exact JSON string-event scanning

The Classic cursor scanner searches UTF-16 for a quote, a backslash, or
a code unit below U+0020. The `pair` schedule narrows the discard
scanner's first two vectors to bytes and classifies them together.
Signed saturation preserves ASCII and sends every other value to a byte
outside the event set. The `tail` schedule replaces the 16-byte loop's
vector comparison with two packed GP checks. It reads both words before
looking at their flags, preserving the original load's trap boundary.
`both` enables the two changes together.
[WebAssembly signed narrowing](https://webassembly.github.io/spec/core/exec/numerics.html#op-narrow).

Set `AS_SIMD_JSON_STRING_EVENTS` to `pair`, `tail`, or `both` to try a
schedule. The transform checks the upstream scanner's syntax tree
before changing it. The check covers all UTF-16 code units at every
position in 8-, 16-, and 32-unit spans, as well as traps on overstated
memory spans. The pinned Classic modules use json-as `05a114f0`.
The scanner also passed this check at json-as `4bbe5d86`.

## Complete Classic models on M4 Max

GitHub Events, Poet, and both Twitter layouts completed in V8,
JavaScriptCore, and Wago. This includes the same upstream plain SIMD
build, the existing as-simd optimizer, and all three experimental
schedules. The table gives geometric means of direct paired results
for the GP tail schedule across the four layouts.

| Runtime | Parse vs upstream | Validate vs upstream | Parse vs as-simd | Validate vs as-simd |
| --- | ---: | ---: | ---: | ---: |
| V8 | 0.97× | 1.04× | 1.00× | 1.02× |
| JavaScriptCore | 0.96× | 0.95× | 1.01× | 0.97× |
| Wago | 0.99× | 1.02× | 0.99× | 1.02× |

GitHub Events validation reached 4,657 MiB/s on V8 and 3,650 MiB/s
on Wago, improving 13.2% and 9.0% over upstream. Poet validation with
the same schedule fell to 0.90× on V8 and 0.82× on JavaScriptCore.
The paired-entry schedule reduced aggregate validation throughput on
all three runtimes. All three schedules remain opt-in.

Wago used the alternate code generation settings below. The host
ran on AC power with background virtualization and Docker activity.
[Raw samples and per-layout results](results/arm64).

## Reproduce

Prepare the [Classic source and typed fixtures](../classic#reproduction)
first. The build creates fresh native, matched as-simd, and scheduled
binaries with the same compiler options. It checks the optimizer's
diagnostics to verify that the cursor rule applied. The timing runner
checks the full typed models and exact serialized output before timing
parse, serialize, and validate separately.

```sh
npm run build:transform
node corpora/json-as/string-events/check.mjs
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=1
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
wago=build/json-string-events/wago-build
out=build/json-classic/string-events/results
sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/json-as/window-scan/wago.go "$revision"
AS_SIMD_FIRST_LANE_JOBS=3 sh corpora/json-as/first-lane/run.sh build
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: Classic JSON string events' -- \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$wago/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```
