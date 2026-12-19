# Packed JSON string serialization

This corpus measures the short and medium UTF-16 writers from json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. The source variants run after
the pinned json-as transform, so its existing record and escaping passes
see the original package. The payloads exercise three complete typed
models. The short-string benchmark repeats the clean one- to seven-unit
strings found in the same Twitter fixture.

The GP variant checks ASCII groups with packed integer arithmetic. The
SIMD variant places two overlapping endpoint loads in one vector for
classification and reuses the loaded words for the stores. The combined
variant also checks 8–15 unit strings with one combined SIMD predicate.
The candidate checks that source and destination stay on their respective
64 KiB pages and that forward writes cannot affect later reads. Cases
outside the fast path use the original writer.

The compatibility test compares exact escaped strings and checks
unaligned inputs, memory-page boundaries, overlapping spans, and partial
writes before traps. Set `AS_SIMD_PACKED_JSON_STRINGS=gp|simd|both` to
select the corresponding transform schedule.

### Relocated writer qualification

The opt-in packed short-string and escape-resume schedules match the
fingerprinted writer declarations across package names and filenames. The
short-string schedule also verifies that the imported `BACK_SLASH` constant
is 92. Changed writer operations or delimiter values fail the proof. The
runtime check compiles the pinned source as `writer.ts` and compares the
quoted-store schedule with the control across escaped strings, overlaps,
page edges, and partial writes before traps.

```sh
atock -t build -d 'as-simd: pinned JSON writer corpus' -- env \
  JSON_PACKED_ROOT=build/json-packed-relocated JSON_PACKED_MODELS=twitter \
  node corpora/json-as/packed-strings/build.mjs arm64 --quoted
atock -t test -d 'as-simd: relocated JSON writer' -- \
  node corpora/json-as/packed-strings/check-relocated-packed.mjs build/json-packed-relocated
```

## Structural copy qualification

The clean copy loops after an escape now have a structural proof that
also applies to independent AssemblyScript code. The pinned writer's
entry shortcut and escape expansion still use their existing matching
rules. The [guarded copy fixture](../../first-match#guarded-simd-free-copies)
checks exact copy bytes and trap behavior separately.

We compared nine SIMD-free builds with the preceding transform using
AssemblyScript 0.28.21. Both builds used the same import root so the
polyfill paths and Wasm function ordering matched. The raw range
exports were checked with escaped and malformed inputs and near page
edges. The [hashes](structural-copy-defaults.json) include Canada,
CITM Catalog, and Twitter Classic model builds.

The qualification also builds the pinned serializer with Bulk Memory
for x64. V8 and JavaScriptCore select the bounded copy windows, and
the Wago build matches its control byte for byte. All three profiles
are compared with stock SIMD on managed strings across the 512-byte
guard and 64 KiB window boundaries. The [copy window sweep](../../first-match#copy-window-sweep-on-ryzen-5950x)
reports kernel throughput separately from this serializer correctness check.

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/first-match/check-copy-runs.mjs
  node corpora/json-as/packed-strings/qualify-copy-runs.mjs
'
```

## M4 Max measurements

| Workload | Runtime | Current transform → packed SIMD | Speedup |
| --- | --- | ---: | ---: |
| Short clean Twitter strings | V8 | 2,356 → 2,894 MiB/s | 1.23× |
| Short clean Twitter strings | JavaScriptCore | 1,795 → 3,173 MiB/s | 1.77× |
| Complete Twitter serialization | V8 | 3,972 → 3,897 MiB/s | 0.98× |
| Complete Twitter serialization | JavaScriptCore | 2,658 → 2,825 MiB/s | 1.06× |
| Complete CITM serialization | Wago | 2,228 → 1,971 MiB/s | 0.88× |

The GP and combined candidates did not consistently improve complete
serialization. The three schedules remain opt-in. The pinned ARM64 Wago
compiler failed register allocation for every Twitter build, including the
controls, and for the plain Canada build. The transformed Canada builds
compiled and ran, ranging from 306 to 310 MiB/s.
[JavaScript samples](results/arm64/js), [Wago Canada](results/arm64/wago-canada),
[Wago CITM](results/arm64/wago-citm).

## Ryzen 7 7800X3D measurements

The same packed SIMD variant on Hub, in MiB/s from the paired control and
candidate. Whole models use UTF-8 input bytes. The short-string kernel uses
UTF-16 input bytes.

| Workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Short clean Twitter strings | 1,426 → 1,818 | 1,193 → 2,027 | |
| Complete Canada serialization | 495 → 499 | 496 → 497 | 375 → 376 |
| Complete CITM serialization | 1,098 → 1,027 | 959 → 985 | 1,204 → 1,264 |
| Complete Twitter serialization | 1,188 → 1,236 | 1,086 → 1,120 | 3,104 → 2,845 |

All three models ran on x64 Wago. The short-writer gains were larger than
the gains on full models, and Wago's Twitter throughput fell by 8%.
The writer schedules remain opt-in. [Raw Hub samples](results/x64).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with installed
dependencies. Set `JSON_AS_DIR` to use another checkout. The build reads
the pinned commit without changing that checkout. Build the
[typed-model Wago runner](../window-scan#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
out=build/json-packed-strings
node corpora/json-as/packed-strings/build.mjs "$arch"
node corpora/json-as/packed-strings/check.mjs "$out/$arch/v8"/raw-{plain,gp,simd,both}.wasm
atock -t bench -d 'as-simd: packed JSON strings' -e 10m -- \
  sh corpora/json-as/packed-strings/measure.sh "$arch" "$out/results" "$WAGO_MODEL_RUNNER"
node corpora/json-as/packed-strings/report.mjs "$arch" "$out/results"
```

Use `arch=x64` on Hub. The report verifies input hashes, Wasm hashes,
and both module orders. Complete models report MiB/s of UTF-8 JSON
input. The short-string measurement reports MiB/s of UTF-16 input.

Set `JSON_MEASURE=js` or `JSON_MEASURE=wago` on both the capture and
report commands to run each independently. Set `JSON_WAGO_MODELS` to a
space-separated list to restrict Wago to the supported models. For ARM64
Canada, use `JSON_WAGO_MODELS=canada JSON_WAGO_PROFILES="control gp simd both"`.

Run `node corpora/json-as/packed-strings/verify.mjs "$arch" v8 simd` to
compare the automatic writer body with its handwritten counterpart and
rerun the correctness check.

## Packed words with SIMD disabled

The SIMD-free `hybrid` schedule introduced at `e2775bab` recognizes
the checked json-as string writers and uses two packed paths. A clean string
with disjoint, in-bounds spans is scanned with 64-bit words and copied in
one operation. On a failed scan the range writer still handles its
32-byte ASCII loop and tail with packed words. It checks the upper
eight bytes of each 16-byte store before writing the lower eight to
preserve partial writes on traps.

The matcher now follows the writer's proven `BACK_SLASH` import instead of
requiring a particular source path. A relocated `writer.ts` with the same
checked operations selects the packed schedule. Changed writer operations
or delimiter data are rejected. `build-words.sh` compiles that relocated
source and compares exact output, overlap, and trap prefixes with the
unoptimized writer.

Complete typed model serialization on M4, measured in MiB/s of source
JSON. Each entry pairs the new schedule with the previous SIMD-free
default. Both engines ran the same Wasm modules.

| Model | V8 | JavaScriptCore |
| --- | ---: | ---: |
| Twitter | 128 → 346 (2.70×) | 147 → 403 (2.74×) |
| CITM Catalog | 695 → 2,013 (2.89×) | 789 → 2,165 (2.75×) |
| Canada | 577 → 586 (1.01×) | 550 → 607 (1.10×) |

All models passed the independent typed projection and exact serialized
output checks. Parse-only runs in fresh instances stayed within 3.1%
of the previous build on both engines. The automatic binaries matched
the timed hybrid binaries byte for byte and validated with SIMD disabled.
Pinned ARM64 Wago still exhausted GP registers before running the
complete Twitter module.

On the Ryzen 7 7800X3D, the complete Twitter model ran with SIMD disabled
in all three runtimes. The rates are MiB/s of source JSON during
serialization.

| Runtime | Previous SIMD-free writer | Hybrid packed writer | Speedup |
| --- | ---: | ---: | ---: |
| V8 | 114 | 301 | 2.63× |
| JavaScriptCore | 123 | 324 | 2.63× |
| Wago | 84 | 217 | 2.58× |

All three runners used the same two Wasm binaries and the same input.
The paired Wago runs checked exact serialized output against the
previous writer. [Ryzen measurements](word-ryzen-results).

### Reproduce the packed-word runs

```sh
npm run build:transform
sh corpora/json-as/packed-strings/build-words.sh arm64 twitter citm_catalog canada
atock -t bench -d 'as-simd: packed JSON writers' -e 10m -- \
  sh corpora/json-as/packed-strings/measure-words.sh twitter citm_catalog canada
AS_SIMD_JSON_PARSE_ONLY=1 atock -t bench -d 'as-simd: JSON parse checks' -e 10m -- \
  sh corpora/json-as/packed-strings/measure-words.sh twitter citm_catalog canada
out=build/json-word-writer
for model in twitter citm_catalog canada; do
  node corpora/json-as/string-entry/report-guarded.mjs "$out/modules" "$out/results-$model" word-writer "$model"
  node corpora/json-as/string-entry/report-guarded.mjs "$out/modules" "$out/parse-only-$model" word-parse-only "$model"
done
```

Set `AS_SIMD_JSON_STRING_WORDS=0` to select the previous SIMD-free
writer, or use `clean`, `stream`, or `hybrid` for explicit comparisons.
[Serialization samples](word-results), [parse-only samples](word-parse-results),
[Twitter schedule sweep](word-screen-results).

To reproduce the Ryzen module hashes use `x64 twitter` with
`build-words.sh`. The [Wago model runner](../window-scan#reproduce)
accepts `AS_SIMD_JSON_PHASE=serialize` and the trailing arguments
`twitter 0 hybrid` after the pinned Wago revision. Run forward and
reverse under the host lock and save the receipts as
`wago-forward.jsonl` and `wago-reverse.jsonl`.

```sh
node corpora/json-as/string-entry/report-guarded.mjs build/json-word-writer/modules \
  corpora/json-as/packed-strings/word-ryzen-results word-writer twitter
```

### Packed escape handling

The opt-in `escape` schedule builds the original UTF-16 event mask from
two 64-bit words and copies the escape suffix without boxed vectors. Its
Unicode and post-escape prefix loops also use packed words. The event
mask retains the original ASCII and conservative Unicode markers.

On M4, complete Twitter serialization reached 985 MiB/s on V8 and
1,054 MiB/s on JavaScriptCore in direct comparisons with the hybrid
default, gains of **2.58×** and **2.47×**. In separate comparisons with
the pre-optimization fallback, the rates were 970 and 1,077 MiB/s,
**6.90×** and **6.50×**. CITM Catalog serialization reached 2,265 and
2,374 MiB/s against that pre-optimization build.

CITM Catalog parse-only throughput fell by about 12% on both engines
against the hybrid build. The full `escape` schedule remains opt-in.
All measured variants passed full typed-model validation and exact
serialization checks. The V8 profile at 3,200 serializations recorded
1,179 allocator and GC samples with packed escapes and 3,527 with the
hybrid build.

Use the build commands above to prepare `escape`. Set
`AS_SIMD_JSON_WORD_BASE=hybrid` when running `measure-words.sh` for the
direct comparison, then pass `word-escape` to the reporter. Also set
`AS_SIMD_JSON_PARSE_ONLY=1` and use `word-escape-parse-only` to reproduce
the isolated parse comparison.

[Hybrid comparisons](escape-results), [original fallback comparisons](escape-full-results),
[isolated parse samples](escape-parse-results), [V8 profiles](escape-profiles).

### Packed escape mask baseline

The ARM64 and untargeted SIMD-free builds at `d7c8f026` select
`escape-mask` at `-O3` for the recognized json-as writers. Compared with
`hybrid`, it packs the exceptional block mask and suffix copies while
retaining the existing Unicode and post-escape prefix loops.

| Complete model serialization | V8, hybrid → default | JavaScriptCore, hybrid → default |
| --- | ---: | ---: |
| Twitter | 377 → 574 MiB/s (1.52×) | 436 → 678 MiB/s (1.56×) |
| CITM Catalog | 2,008 → 2,109 MiB/s (1.05×) | 1,615 → 1,732 MiB/s (1.07×) |
| Canada | 659 → 655 MiB/s | 649 → 649 MiB/s |

Fresh parse-only throughput was within 3.1% of the hybrid build across
all three models. When each timed iteration parsed and serialized the
same document, Twitter improved from 294 to 394 MiB/s on V8 and from
336 to 406 MiB/s on JavaScriptCore. Canada and CITM Catalog stayed within
3.3%. All automatic modules validated without SIMD. The Twitter and
CITM automatic builds matched the explicitly timed schedules byte for
byte.

Set `AS_SIMD_JSON_ESCAPE_SPLIT=1` for both the build and the comparison
to include `escape-mask` and `escape-copy`. To reproduce the combined
timing, set `AS_SIMD_JSON_WORD_BASE=hybrid AS_SIMD_JSON_ROUNDTRIP=1`
and report the `escape-roundtrip-<model>` results with
`word-escape-roundtrip`.

[Serialization samples](mask-results), [fresh parse samples](mask-parse-results),
[round-trip samples](mask-roundtrip-results), [split schedule samples](escape-split-results).

### One-pass clean-prefix copying

The opt-in `escape-prefix` schedule classifies and copies complete
32-byte clean blocks in one pass, then resumes the existing writer at
the first dirty block. It checks memory bounds and disjointness before
writing the prefix. Short strings retain the tiered schedule's checks.

At complete-model serialization on M4 Max, the rates in MiB/s of input
JSON were:

| Model | V8, tiered → one pass | JavaScriptCore, tiered → one pass |
| --- | ---: | ---: |
| Twitter | 907 → 768 | 1,002 → 847 |
| Canada | 659 → 665 | 653 → 653 |
| CITM Catalog | 2,266 → 2,321 | 1,730 → 1,722 |

Twitter serialization fell 15–16%, so `escape-tiered` remains the default.
All three models produced identical serialized bytes on Node. The pinned
ARM64 Wago runner matched Canada and CITM Catalog in correctness mode.
It exhausted GP registers compiling xjb-as's `dtoa_buffered` in both
Twitter builds. The timing capture ran on AC power with background VM
and desktop activity. [Raw samples](prefix-results).

Build with `AS_SIMD_JSON_ESCAPE_PREFIX=1` and run the measurement script
with `AS_SIMD_JSON_WORD_BASE=escape-tiered`. Use `word-escape <model> escape-tiered`
after the modules and results directories in `report-guarded.mjs`.

### Tiered Unicode suffix copying

The current ARM64 and untargeted SIMD-free builds select
`escape-tiered` at `-O3`. It packs the Unicode prefix loop and
uses packed words for post-escape spans of at least 64 bytes. Shorter
post-escape spans retain the original loop.

| Complete Twitter model | V8, mask → tiered | JavaScriptCore, mask → tiered |
| --- | ---: | ---: |
| Serialization | 565 → 887 MiB/s (1.57×) | 665 → 1,026 MiB/s (1.54×) |
| Parse-and-serialize rounds | 398 → 540 MiB/s (1.36×) | 411 → 587 MiB/s (1.43×) |

Fresh parse, serialization, and round trips on the complete Canada and
CITM Catalog documents stayed within 2% of the packed mask build on both
engines. Fresh Twitter parse also stayed within 2%. The automatic
binaries matched the timed tiered binaries byte for byte.

The pinned ARM64 Wago runner exhausted GP registers while compiling
the automatic Twitter module, so this run has V8 and JavaScriptCore
throughput only.

In the normalized CITM WAT, the fully packed `escape` build changed
the GC root walk among the 164 function bodies reached by direct calls
from `parse`. The tiered build preserved all 164 relative to
`hybrid`. The comparison uses direct call bodies and canonicalizes
generated inline labels.

Build with `AS_SIMD_JSON_ESCAPE_SPLIT=1 AS_SIMD_JSON_WORD_WAT=1` to
include the suffix variants and their WAT. Run the measurement script with
`AS_SIMD_JSON_WORD_BASE=escape-mask` to compare against the mask
baseline. Use `AS_SIMD_JSON_PARSE_ONLY=1` or
`AS_SIMD_JSON_ROUNDTRIP=1` for the corresponding measurements.
Pass `escape-mask` as the baseline argument after the model name in
`report-guarded.mjs`.

[Model samples](tiered-results), [fresh parse samples](tiered-parse-results),
[round-trip samples](tiered-roundtrip-results), [split prefix samples](suffix-split-results),
[CITM parser profiles and call comparison](tiered-profiles).

### Packed opening and closing quotes

`AS_SIMD_PACKED_JSON_STRINGS=quoted` uses the exact SIMD escape predicate
and emits the opening and closing quotes as part of the payload stores.
It handles two through seven UTF-16 units, including clean non-ASCII
input. Two-unit strings use one 64-bit store. Three- through six-unit
strings use two stores that can overlap. Seven-unit strings also store
the middle unit. All stores end within the quoted string. The existing
page and overlap checks protect the reordered addresses, and exceptional
input uses the ordinary writer.

The complete-model comparison includes upstream without as-simd, the
existing transform, the SIMD check with separate quote stores, and the
fused quote stores. In the pinned minified fixtures, Twitter has 1,836
string values of two through seven UTF-16 units. CITM has 13 and Canada
has three. These counts describe input values, including those that may
need escaping, and exclude typed field names.

The table gives MiB/s on M4 Max. The short-string row counts UTF-16
input bytes. The other rows count UTF-8 source bytes and include the
complete serializer. Each arrow is the paired control and fused-store
build, combined from both process orders.

| Workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Short clean Twitter strings | 2,472 → 2,954 (1.19×) | 1,911 → 3,222 (1.69×) | |
| Twitter serialization | 3,599 → 3,279 (0.91×) | 2,478 → 2,755 (1.11×) | 3,610 → 3,694 (1.02×) |
| CITM Catalog serialization | 3,036 → 3,060 (1.01×) | 1,773 → 1,738 (0.98×) | 2,970 → 2,897 (0.98×) |
| Canada serialization | 730 → 755 (1.03×) | 741 → 572 (0.77×) | 421 → 421 (1.00×) |

The standalone separate-store SIMD variant reached 2,865 MiB/s on V8
and 3,285 on JavaScriptCore in its own pairs. The fused schedule stays
opt-in. Complete Twitter serialization lost throughput in both V8
process orders, and the JavaScriptCore Canada pair varied by order.
The host ran on AC power with an active VM and desktop processes. Wago
compiled and verified all three models with the settings below.
[Raw samples and verified summary](results/arm64-quoted.tar.gz).

```sh
npm run build:transform
export JSON_PACKED_ROOT=build/json-packed-quotes
export JSON_PACKED_PROFILES='plain simd quoted' JSON_WAGO_PROFILES='plain control simd quoted'
export JSON_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
root=$JSON_PACKED_ROOT
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/json-as/window-scan/wago.go "$JSON_WAGO_REVISION"
atock -t bench -d 'as-simd: fused quotes in full JSON models' -e 7m -- \
  sh -ec '
    node corpora/json-as/packed-strings/build.mjs arm64 --quoted
    for engine in v8 jsc wago; do
      dir="$JSON_PACKED_ROOT/arm64/$engine"
      node corpora/json-as/packed-strings/check.mjs "$dir/raw-plain.wasm" "$dir/raw-control.wasm" "$dir/raw-simd.wasm" "$dir/raw-quoted.wasm"
    done
    sh corpora/json-as/packed-strings/measure.sh arm64 "$JSON_PACKED_ROOT/results" "$JSON_PACKED_ROOT/runner/wago"
  '
node corpora/json-as/packed-strings/report.mjs arm64 "$root/results"
```

Set `JSON_PACKED_MODELS` to a space-separated list of models before
building, measuring, and reporting to compare another subset of Classic.

### Classic comparison on short-string-heavy models

The minified OTFCC, Lottie, and Poet payloads contain 46,176, 1,922, and
9,957 string values of two through seven UTF-16 units, respectively.
These counts cover input values before model projection and exclude
field names. OTFCC has the most such values, but its 63 MiB payload
also contains substantial numerical data. The build streams the pinned
payloads into the staging directory.

This batch uses Classic's `-O3` AssemblyScript settings and `wasm-opt`
postprocessing. Each JavaScript engine compares the fused writer directly
with upstream json-as and with the matched as-simd control. Wago rotates
all four builds. Every run checks that the serialized model bytes agree
before collecting throughput samples. Only serialization is timed.

Fused-quote serialization in MiB/s on Apple M4 Max. Parentheses give the
ratio against the matched as-simd control, followed by the direct ratio
against untransformed json-as. The Wago ratios use the same rotating run.

| Model | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Lottie | 10,294 (1.01×, 1.06×) | 8,894 (0.94×, 1.06×) | 9,832 (1.02×, 0.99×) |
| Poet | 7,804 (0.95×, 0.96×) | 6,794 (1.01×, 0.97×) | 6,431 (1.00×, 0.99×) |

OTFCC's source contains 46,176 short string values, but its generated
model stores the containing sections as `JSON.Raw`. The control,
separate-store SIMD, and fused-store binaries matched byte-for-byte on
all three runtimes. Their timing differences do not measure the quote
rewrite. Typed `JSON.Raw` fields copy bytes verbatim. The separate
Classic `JSON.Obj` forwarding workload can exercise the retained-source
scanner. [Source scanner experiment](../source-ranges).

All three models matched the reference output on Wago as well as the
JavaScript engines. The results keep fused stores opt-in.
[Raw paired samples and verified summaries](results/arm64-quoted-classic.tar.gz).

```sh
npm run build:transform
export JSON_PACKED_ROOT=build/json-packed-quotes-classic JSON_PACKED_MODELS='otfcc lottie poet'
export JSON_PACKED_CLASSIC=1 JSON_PACKED_SERIALIZE_ONLY=1
export JSON_PACKED_PROFILES='plain simd quoted quoted-plain' JSON_WAGO_PROFILES='plain control simd quoted'
export JSON_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
root=$JSON_PACKED_ROOT
sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/json-as/window-scan/wago.go "$JSON_WAGO_REVISION"
atock -t bench -d 'as-simd: packed quotes in short-string-heavy Classic models' -e 12m -- \
  sh -ec '
    node corpora/json-as/packed-strings/build.mjs arm64 --quoted
    sh corpora/json-as/packed-strings/measure.sh arm64 "$JSON_PACKED_ROOT/results" "$1"
  ' sh "$root/runner/wago"
node corpora/json-as/packed-strings/report.mjs arm64 "$root/results"
```

## Reusing the ASCII escape classification after expansion

The SIMD writer scans subsequent clean text in 32-byte blocks after
expanding an escape. If the packed classifier finds a candidate, the
stock path starts a second Unicode-aware scan from the same address.
For an ASCII escape in the first half, that scan immediately returns
without writing. The `low` schedule returns that position directly.
The `both` schedule also handles an ASCII escape in the second half
when the first half is known clean. In that case it copies the
already-loaded first half and returns the second half's address.
Conservative Unicode hits still follow the original scan.

Build the pinned Classic writer at `-O3` with the same `wasm-opt`
postprocessing on all builds. The focused checks exercise every
escape position across two packed blocks, including paired and
unpaired surrogates and non-ASCII characters near the event. The
full-model harness compares serialized bytes before collecting timing
samples on V8, JavaScriptCore, and Wago.

The two-half schedule improved complete GitHub Events serialization in
both module orders on all three engines. These are MiB/s of input JSON.
The first ratio is to the matched as-simd build. The second is to plain
json-as. The JavaScript harness captures those two comparisons separately.

| Model | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Twitter | 7,381 (1.005×, 1.018×) | 4,878 (1.153×, 1.018×) | 5,216 (1.010×, 1.018×) |
| GitHub Events | 4,975 (1.096×, 1.040×) | 4,937 (1.017×, 1.031×) | 4,800 (1.042×, 1.020×) |
| CITM Catalog | 4,350 (0.995×, 1.008×) | 2,334 (1.018×, 1.033×) | 3,240 (1.026×, 1.010×) |

JavaScriptCore's Twitter result against the matched build varied from
1.046× to 1.271× between process orders. The one-half schedule reached
0.910× the matched build on V8 Twitter. Both schedules remain opt-in as
`AS_SIMD_JSON_ESCAPE_RESUME=low|both`. This capture ran on M4 Max with
AC power and background VM activity. Wago used the alternate register
allocation settings in the recipe.
[Raw timing data and verified summary](results/escape-resume-arm64.tar.gz)

```sh
export JSON_PACKED_ROOT=build/json-escape-resume
export JSON_PACKED_MODELS='twitter github_events citm_catalog'
export JSON_PACKED_CLASSIC=1 JSON_PACKED_SERIALIZE_ONLY=1
export JSON_PACKED_PROFILES='low both low-plain both-plain'
export JSON_WAGO_PROFILES='plain control low both'
export JSON_WAGO_REVISION=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
root=$JSON_PACKED_ROOT
atock -t build -- sh -c 'npm run build:transform && node corpora/json-as/packed-strings/build.mjs arm64 --escape-resume'
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/json-as/window-scan/wago.go "$JSON_WAGO_REVISION"
atock -t test -- sh -c '
  root=$JSON_PACKED_ROOT
  node corpora/json-as/packed-strings/check.mjs --resume "$root"/arm64/v8/raw-*.wasm
  bun corpora/json-as/packed-strings/check.mjs --resume "$root"/arm64/jsc/raw-*.wasm
'
atock -t bench -d 'as-simd: JSON Classic escape resume' -e 4m -- sh corpora/json-as/packed-strings/measure.sh arm64 "$root/results" "$root/runner/wago"
node corpora/json-as/packed-strings/report.mjs arm64 "$root/results"
```

### All 16 Classic layouts

The full comparison uses the pinned Classic manifest and measures
serialization from an already parsed model. Each candidate runs
against plain json-as and the matched as-simd profile on both
JavaScript engines. Wago runs all three builds together. The verifier
checks inputs, module hashes, both run orders, and all nine samples.

All 16 layouts completed on all three engines on M4 Max. The table
reports geometric mean throughput ratios for the two-half schedule.

| Runtime | vs. matched as-simd | vs. plain json-as | Layouts faster in both orders vs. matched |
| --- | ---: | ---: | ---: |
| V8 | 1.012× | 1.020× | 7 of 16 |
| JavaScriptCore | 1.002× | 1.018× | 4 of 16 |
| Wago | 1.009× | 1.010× | 7 of 16 |

GitHub Events minified gained 3.9% on V8 against the matched build,
with gains of 3.8% and 4.0% by run order. JavaScriptCore gained 7.1%
on minified GSOC 2018 but lost 3.7% on pretty Lottie in both-order
aggregate. Wago lost 4.3% on pretty Lottie. OTFCC's matched Wasm
was byte-identical on all three engines. The other eight models
compiled with the rewrite. The existing default stays in place.
The capture includes VM activity and used the documented Wago
code-generation settings.
[Raw samples and verified full-corpus results](results/escape-resume-classic-arm64.tar.gz)

```sh
export AS_SIMD_JSON_STRING_EVENTS_CORPUS=escape-resume
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
runner=build/json-escape-resume/runner
out=build/json-classic/string-escape-resume/results
atock -t build -- sh -eu -c '
  npm run build:transform
  sh corpora/json-as/classic.sh prepare
  AS_SIMD_FIRST_LANE_JOBS=6 sh corpora/json-as/first-lane/run.sh build
'
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/json-as/window-scan/wago.go "$revision"
atock -t bench -d 'as-simd: full Classic escape resume' -e 10m -- sh corpora/json-as/first-lane/run.sh measure "$out" "$runner/wago" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```
