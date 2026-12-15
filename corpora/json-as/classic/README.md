# json-as main with and without as-simd

This comparison uses the nine corpora and 16 layouts in the classic
manifest at json-as main `05a114f0f7223ee59513ea6c56a856933496fa58`.
The baseline uses the json-as transform alone. The candidate adds
as-simd `10c78e1c` with an explicit ARM64 runtime profile. Both use
AssemblyScript 0.28.20 at `-O3`, strict SIMD parsing, caching disabled,
and json-as's Binaryen postprocessing with wasm-opt 130. Only the
candidate uses as-simd.

## M4 Max results

The table gives the geometric mean throughput ratio of as-simd to
json-as main across the completed layouts. A ratio above 1× favors
as-simd.

| Runtime | Layouts | Typed parse | Owned serialize | Validate |
| --- | ---: | ---: | ---: | ---: |
| V8 | 16 of 16 | 1.004× | 0.984× | 0.972× |
| JavaScriptCore | 16 of 16 | 0.988× | 1.014× | 1.000× |
| Wago | 12 of 16 | 0.998× | 1.010× | 1.017× |

The full-model aggregate stayed near parity with json-as main. The
V8 and JavaScriptCore comparisons cover all nine corpora. Wago aborted
during repeated Twitter calls and failed to compile Lottie's serializer,
so its geometric mean covers seven corpora. The capture ran on battery
with background VM activity.

JavaScriptCore's pretty Twitter parse was slower in both process orders
(0.90× and 0.76×). V8's Canada validation was slower in both layouts.
V8 OTFCC serialization also lost in both orders, with substantial
variation in the size of the loss (0.80× and 0.42×).
[Per-layout rates in MiB/s](results/arm64-summary.jsonl),
[raw timings and Wago errors](results/arm64.tar.gz).

The follow-up on Canada paired exact binary64 divisions with SIMD. Full-model
timing across both layouts showed no repeatable gain, so the experiment stays
in the corpus. [Coordinate division results](../coordinate-pairs).

A five-layout follow-up compared two ways to locate the first matching
string lane in GP registers. The full-model results kept both schedules
opt-in. [First-lane source and timings](../first-lane).

The later ARM64 V8 digit-probe comparison measured Canada validation
at 1.19× json-as main for minified input and 1.11× for pretty input.
It covers four classic layouts, including a 0.93× result for Poet
validation. [Page-probe full-model comparison](../digit-runs#classic-models-with-the-single-page-probe).

The packed number-prefix experiment targets the first few integer digits
before the long-run scanner. The Classic runner compares both schedules
with the matched as-simd control and the stock SIMD build.
[Number-prefix source and reproduction](../number-prefix).

A packed short-key probe finished all 16 layouts across the three
engines using Wago's alternate code generation. Against the matched
as-simd control, Wago gained 5.7% on OTFCC parse and 7.2% on Poet
minified validation. Aggregate parse stayed near parity and the
probe remains opt-in. [Short-key comparison](../short-keys).

A follow-up packed the strict key scanner's event checks on json-as main
`4bbe5d86`. Across all 16 layouts, aggregate validation fell 19–22%
across the three runtimes despite smaller Wasm. [Grouped key checks](../short-keys#grouping-strict-key-event-checks).

A separate four-layout run compared native SIMD and GP schedules for
UTF-16 string events. The GP tail helped GitHub Events validation on
V8 and Wago. Poet validation regressed, so the schedules remain opt-in.
[String-event comparisons](../string-events).

A later exact packed continuation test covered all 16 layouts in all
three engines. Extracting the event position in GP registers improved
V8 validation by 2.3% across the corpus and by 24% on pretty Poet.
The schedule remains opt-in. [Exact continuation results](../string-events#exact-events-in-the-long-discard-scan).

The late SIMD mask-count batching pass produced byte-identical ARM64
V8 Wasm with the pass on and off for the pinned Twitter, Canada, and
CITM Catalog models. This comparison covers the full parse,
serialize, and validate modules before wasm-opt.
[Module hashes](results/late-mask-identity.json).

Reusing the packed ASCII escape mask after expanding a string escape
improved complete GitHub Events serialization by 9.6% on V8, 1.7% on
JavaScriptCore, and 4.2% on Wago against the matched as-simd build.
This opt-in test covers three minified models.
[Escaped-string serialization comparison](../packed-strings#reusing-the-ascii-escape-classification-after-expansion).
Across all 16 layouts, the two-half schedule reached 1.012× on V8,
1.002× on JavaScriptCore, and 1.009× on Wago versus the matched
as-simd control. It remains opt-in.
[Full Classic escape-resume results](../packed-strings#all-16-classic-layouts).

### Wago correctness follow-up

Both failures reproduced in the baseline module built without as-simd.
Twitter aborted during repeated parsing in AssemblyScript's `__typeinfo`
with `Index out of range`. Lottie's baseline serializer exhausted GP
registers in xjb-as's binary64 formatting path, including in a build
before `wasm-opt` postprocessing. Disabling RailIR recovered repeated
Twitter parsing. Disabling X8 pinning recovered compilation of Lottie's
serializer. With both settings, all 16 layouts passed the Wago output
check at the pinned revision, and both Twitter and both Lottie layouts
passed 32 repeated parses with eight retained outputs. The published
timings use the default backend.

After rebuilding the model runner, these commands check all 16 layouts
and run a separate Wago-only timing batch with the alternate codegen
settings. The report verifies the compiler settings from the receipts.

```sh
root=build/json-classic
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
export AS_SIMD_CLASSIC_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
sh corpora/json-as/classic.sh check-wago "$WAGO_RUNNER"
export AS_SIMD_CLASSIC_ENGINES=wago
out="$root/results-wago-alternate"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Wago Classic alternate codegen' -- \
  sh corpora/json-as/classic.sh measure "$out" "$WAGO_RUNNER"
node corpora/json-as/report-classic.mjs "$out"
```

## Method

The runner times complete typed parsing, owned serialization, and
validation separately. Before timing, both builds must validate the
input and produce identical serialized bytes. The JavaScript harness
also checks the full model against the upstream Python oracle. Each
process alternates the module order across nine retained samples, and
a second process starts from the opposite order. The parsing and
serialization loops retain eight outputs. Both Wasm modules receive
the same pre-decoded UTF-16 text, and reported throughput counts the
original UTF-8 input bytes. The report checks the input and module hashes
before calculating throughput from the two process medians.

## Reproduction

Build the Wago model runner from
[`window-scan/wago.go`](../window-scan/wago.go) using Wago revision
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`. Set `WAGO_RUNNER` to its
absolute path. Use a sibling json-as checkout containing the pinned
source, or pass its path as `JSON_AS_DIR`. The build stages the Git
revision without editing that checkout.

```sh
npm run build:transform
AS_SIMD_JSON_DIGITS=0 sh corpora/json-as/classic.sh build
export AS_SIMD_CLASSIC_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/json-classic/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: json-as main full classic comparison' -- \
  sh corpora/json-as/classic.sh measure "$out" "$WAGO_RUNNER"
node corpora/json-as/report-classic.mjs "$out"
```

To verify the archived timings, extract `results/arm64.tar.gz` into the
results directory and run the same reporter against the rebuilt modules.
