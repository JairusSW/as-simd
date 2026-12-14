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

## Grouping strict key event checks

`619fdb36` implements a `words` schedule for the first 32 UTF-16 units
of the strict SIMD key scan. After two scalar checks for short keys, each
64-bit load supplies four independent event-table lookups. One GP mask
locates the first event in the group. The original event table still
decides which UTF-16 values match, including when a caller modifies it.
Grouped loads stay in one 64 KiB page. A scalar loop handles prefixes
that cross a page and the final units of the prefix.

The comparison used json-as main
`4bbe5d86a339419289c652954e5c192b98e537f6` and all 16 layouts from
the nine Classic corpora. The figures are geometric means in MiB/s of
input, with the matched as-simd control on the left.

| Runtime | Typed parse | Owned serialize | Validate |
| --- | ---: | ---: | ---: |
| V8 | 1,834 → 1,715 (0.935×) | 4,372 → 4,345 (0.994×) | 3,465 → 2,717 (0.784×) |
| JavaScriptCore | 1,799 → 1,708 (0.950×) | 3,867 → 3,846 (0.995×) | 3,730 → 3,009 (0.807×) |
| Wago | 1,587 → 1,508 (0.950×) | 3,807 → 3,835 (1.007×) | 2,999 → 2,402 (0.801×) |

The grouped scan saved about 42 KiB across the nine compiled modules
per runtime. Twitter minified validation fell to 0.61–0.66× and FGO
typed parsing fell to 0.59–0.65× in both orders across the three runtimes.
The model check passed all 16 layouts, and Wago completed 32 repeated
parses on every layout with alternate code generation.

Grouping issues table reads for positions past the first event. A
lexical count of key lengths estimates 11% more prefix lookups in
minified Twitter, 21% more in CITM Catalog, and 29% more in OTFCC.
Those figures describe the grouping rule applied to the fixtures.
The throughput comparison ran on AC power with background VM and
desktop activity. The default keeps the scalar event checks.
[Per-layout rates](results/grouped-arm64/summary.jsonl),
[raw samples](results/grouped-arm64/arm64.tar.gz).

Build the experiment in a separate worktree. Use the same pinned compiler,
Wago revision, and alternate code generation settings as above.

```sh
git worktree add --detach ../as-simd-grouped-json-keys 619fdb36
cd ../as-simd-grouped-json-keys
npm install --no-save --package-lock=false assemblyscript@0.28.20 typescript@5.9.3
npm run build:transform
node corpora/json-as/short-keys/check.mjs --words
export AS_SIMD_CLASSIC_SOURCE_DIR=build/json-key-words-source
checkout=$(cd "${JSON_AS_DIR:-../json-as}" && pwd)
revision=4bbe5d86a339419289c652954e5c192b98e537f6
mkdir -p "$AS_SIMD_CLASSIC_SOURCE_DIR/upstream"
git -C "$checkout" archive "$revision" assembly bench lib transform package.json |
  tar -x -C "$AS_SIMD_CLASSIC_SOURCE_DIR/upstream"
ln -sfn "$checkout/node_modules" "$AS_SIMD_CLASSIC_SOURCE_DIR/upstream/node_modules"
AS_SIMD_MODEL_OUT="$AS_SIMD_CLASSIC_SOURCE_DIR/models" AS_SIMD_MODEL_PREPARE_ONLY=1 \
  AS_SIMD_CLASSIC=1 JSON_AS_DIR="$AS_SIMD_CLASSIC_SOURCE_DIR/upstream" node corpora/json-as/build-models.mjs
export AS_SIMD_SHORT_KEYS_DIR=build/json-key-words/classic
AS_SIMD_SHORT_KEYS_MODE=words sh corpora/json-as/short-keys/build.sh
export AS_SIMD_CLASSIC_DIR="$AS_SIMD_SHORT_KEYS_DIR" AS_SIMD_CLASSIC_MATCHED=1
export AS_SIMD_CLASSIC_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
AS_SIMD_JSON_CHECK_REPEATS=32 sh corpora/json-as/classic.sh check-wago "$WAGO_RUNNER"
results=build/json-key-words/results
python3 ~/benchmark-lock.py --wait --planned-minutes 4 --owner 'as-simd: grouped JSON key checks' -- \
  sh corpora/json-as/classic.sh measure "$results" "$WAGO_RUNNER"
node corpora/json-as/report-classic.mjs "$results"
```
