# Packed short JSON keys

The strict SIMD cursor scans short keys one UTF-16 unit at a time.
`AS_SIMD_JSON_SHORT_KEYS=1` adds a packed probe for a one- or two-unit
key followed by an immediate closing quote and colon. It checks the
payload and quote against the same event table as the original
scanner. Other layouts, including whitespace before the colon,
continue through the original path.

The probe enters only where the scalar key prefix would use the event
table. Its word load stays within the first code unit's memory page,
so a short key at the end of linear memory keeps its original trap
behavior. The build matches the three affected function bodies before
applying the rewrite. The differential test enumerates all 65,536
UTF-16 values in each short-key position and checks mutated event
entries and page boundaries.

## M4 Max results

All 16 Classic layouts passed output checks on V8, JavaScriptCore,
and Wago. These geometric mean throughput ratios compare the packed
probe with the same as-simd build without the probe.

| Runtime | Typed parse | Owned serialize | Validate |
| --- | ---: | ---: | ---: |
| V8 | 0.999× | 1.015× | 0.990× |
| JavaScriptCore | 1.005× | 1.025× | 0.970× |
| Wago | 0.999× | 1.000× | 1.008× |

Wago OTFCC parse rose from 1,759 to 1,858 MiB/s and Poet minified
validation from 6,808 to 7,300 MiB/s, with gains in both process
orders. FGO validation fell from 2,444 to 2,222 MiB/s on V8 and
from 2,277 to 2,124 MiB/s on JavaScriptCore. JavaScriptCore pretty
Twitter parsing gained 53% in one order and lost 4% in the other.
The probe remains opt-in.

Wago used alternate code generation for both modules. The host
ran on AC with concurrent VM, Docker, and Spotlight activity.
The [per-layout rates](results/arm64-summary.jsonl) report MiB/s
of original UTF-8 input. The [raw samples](results/arm64.tar.gz)
include the input and module hashes and host snapshots.

## Reproduction

The build uses the prepared [Classic modules](../classic#reproduction)
and the same AssemblyScript and wasm-opt settings. It rebuilds both
sides with the current transform and isolates the short-key switch.
Set `WAGO_RUNNER` to the absolute path to the Classic runner built
against Wago revision `40aa8e2f4d6be40040bc2dca142cf85482c389a0`.
The two Wago code generation settings match the [Classic correctness
follow-up](../classic#wago-correctness-follow-up).

```sh
npm run build:transform
node corpora/json-as/short-keys/check.mjs
sh corpora/json-as/short-keys/build.sh
export AS_SIMD_CLASSIC_DIR=build/json-short-keys/classic
export AS_SIMD_CLASSIC_MATCHED=1
export AS_SIMD_CLASSIC_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
results=build/json-short-keys/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Classic JSON short keys' -- \
  sh corpora/json-as/classic.sh measure "$results" "$WAGO_RUNNER"
node corpora/json-as/report-classic.mjs "$results"
```

Extract the raw sample archive into a fresh directory and pass that
directory to the same reporter to replay the summary.
