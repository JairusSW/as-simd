# Native UTF-8 chunk dispatch

The pinned utf-as validator checks four 16-byte chunks per iteration. Its
dense and subdivided paths duplicate the same byte checks. The transform
recognizes this dispatch by its bitmask probes, checker calls, and carry
conditions. It removes a duplicate dense path when present and checks the
carry on the following chunk's clean arm. The carry must be pure and
produce zero in every lane for an ASCII predecessor. These conditions
preserve error bits and the order of checker calls.

The x64 V8 and JavaScriptCore profiles combine this with the existing
adaptive ASCII probe. Their probe widths are 128 and 256 bytes respectively.
Set `AS_SIMD_UTF8_DIRTY_BLOCKS=0` to isolate chunk dispatch or
`AS_SIMD_ASCII_RUNS=0` to turn off the grouped ASCII probe.

## Structural qualification

The [standalone three-chunk scanner](chunk-carry.ts) uses an independent
checker that records every call. The differential test covers every dirty
pattern, exact masks, shared memory, and trapping reads and stores. Matching
also accepts pure sign masks and unsigned comparisons that are zero on
clean lanes.

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/utf-as/native-dirty/check-chunk-carry.mjs
  wasm-tools validate --features all,-simd,-relaxed-simd build/chunk-carry/portable.wasm
  UTF_CHUNK_BUN="$(command -v bun)" node corpora/utf-as/native-dirty/qualify-chunk-carry.mjs
'
```

The reproduction check uses AssemblyScript 0.28.21 and compares the native
defaults and two forced profiles against the previous transform.
[Verified profile hashes](chunk-carry-defaults.json).

### Isolating the carry rewrite on Ryzen 5950X

The carry-off build keeps the current profile's other optimizations,
including grouped ASCII probes. Results use both module orders and
32 MiB of input per sample. Throughput is in MiB/s of UTF-8 input.

| Runtime | Mixed text, carry off | Mixed text, automatic | Mixed text speedup | Six fixtures vs. carry off | Six fixtures vs. stock SIMD |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 10,883 | 12,076 | 1.11× | 1.05× | 1.04× |
| JavaScriptCore | 15,121 | 20,688 | 1.37× | 1.09× | 1.76× |

JavaScriptCore ASCII measured 0.967× the carry-off control. The default
and forced AMD64 Wago builds matched the modules in the previously
archived Wago recordings. [Ryzen samples and report](chunk-carry-results) ·
[Earlier Wago captures](results).

After running the qualification script above, stage
`build/chunk-carry` and the UTF-8 fixtures on Ryzen. Run the following
inside one `atock --on remote -t bench` hold. The capture pinned CPU 2
and used the baseline x64 Bun build.

```sh
dir=build/chunk-carry
inputs=../json-as/assembly/__benches__/payloads
mkdir -p "$dir/results"
export AS_SIMD_UTF8_MANAGED_INPUT=1 AS_SIMD_UTF8_ROUND_BYTES=33554432
for pair in "node v8" "bun jsc"; do
  set -- $pair
  for order in forward reverse; do
    taskset -c 2 "$1" corpora/utf-as/validator/run.mjs "$dir" "$inputs" "$order" \
      x64-plain "x64-$2-carry-off" "x64-$2" > "$dir/results/x64-$1-$order.jsonl"
  done
done
node corpora/utf-as/packed-words/report.mjs "$dir" "$inputs" "$dir/results" chunk-carry
```

## Throughput

Rates are plain AssemblyScript SIMD → selected as-simd profile in MiB/s.
They combine medians from nine samples in each of two opposite module orders,
with approximately 16 MiB processed per round. The fixture calls the public
`UTF8.validateUnsafe` dispatcher on pinned inputs.

| Host and runtime | Dense Unicode | Mixed text | Canada | CITM Catalog | Twitter | Geometric mean across six fixtures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Ryzen V8 | 3,866 → 4,020 | 13,456 → 14,560 | 76,656 → 98,747 | 72,644 → 89,236 | 13,758 → 14,455 | 1.15× |
| Ryzen JavaScriptCore | 7,228 → 7,559 | 16,863 → 22,498 | 29,371 → 98,747 | 29,017 → 94,064 | 17,351 → 23,186 | 2.02× |
| M4 Max V8 | 5,875 → 7,166 | 16,480 → 19,819 | 74,555 → 96,748 | 68,947 → 85,112 | 19,538 → 23,142 | 1.34× |
| M4 Max JavaScriptCore | 7,923 → 10,928 | 18,120 → 29,795 | 60,219 → 95,397 | 57,553 → 90,382 | 22,010 → 32,408 | 1.67× |
| Ryzen Wago | 8,308 → 8,368 | 15,491 → 15,444 | 44,801 → 44,083 | 44,772 → 44,108 | 19,990 → 19,749 | 0.99× |

The sixth fixture is ASCII text. The merged schedule with smaller ASCII
probes reached 24,112 MiB/s on Ryzen JavaScriptCore for Twitter. The selected
schedule had the highest geometric mean. Grouped loads alone made mixed
text slower. On Wago, the merged 256-byte offset probe ran
dense Unicode at 6,753 MiB/s and Canada at 93,693 MiB/s. The existing Wago
profile is selected in the table. The ARM64 rows use the existing carry and
sign-test schedules.

## Reproduce

Use AssemblyScript 0.28.20 and the sibling utf-as and json-as repositories.
Set `arch=arm64` for Apple Silicon. For Wago, use the pinned
[validator runner](../validator#reproduce) and set `UTF_WAGO_RUNNER` to its path.

```sh
npm run build:transform
arch=x64
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/native-dirty/build.sh "$arch" "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: native UTF-8 chunks' -- \
  sh corpora/utf-as/native-dirty/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-native-dirty "$payloads" \
  build/utf-native-dirty/presets native
```

The build compares 4,096 exact error masks covering every combination of
clean and dirty chunks, plus boundary, malformed-input, and trapping cases
against Node's UTF-8 oracle. It compares the x64 defaults byte for byte with
the timed schedules. Pass [the archived results](results) directory to the
reporter to check input hashes, Wasm hashes, and both sample orders.

### Probing after consecutive ASCII blocks

`AS_SIMD_ASCII_RUNS=adjacent2` and `adjacent4` test 128- and 256-byte
groups after two consecutive clean 64-byte blocks. A dirty block breaks
the streak. Successful groups advance the original validator state and
preserve the address of the next block. The matching loop still checks
the accessible memory span before a wider probe. The experiment compares
the fixed retry delay with the existing adaptive retry policy.

```sh
npm run build:transform
arch=x64
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/native-dirty/build-ascii.sh "$arch" "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: consecutive clean UTF-8 blocks' -- \
  sh corpora/utf-as/native-dirty/measure-ascii.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-native-ascii "$payloads" \
  build/utf-native-ascii/results ascii
```

The capture uses the three JSON payloads from json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Pass
[the archived samples](ascii-results) as the report directory to verify
both orders against rebuilt Wasm.

### Wago defaults

The Wago baselines established at `3611e402` on ARM64 and `600ec20c`
on x64 use 256-byte ASCII groups with relative offsets and a fixed
512-byte delay after a failed probe. Each captured default
build is byte-identical to its timed `offset4` module. Set
`AS_SIMD_ASCII_RUNS=0` to isolate the previous transform. The standalone
24-program cohort compiled to identical Wasm with the ASCII rule enabled
and disabled on both targets.

Complete UTF-8 validation on the M4 Max, in MiB/s:

| Input | Plain SIMD | Previous transform | ARM64 Wago default |
| --- | ---: | ---: | ---: |
| ASCII | 32,508 | 33,878 | 77,033 |
| Dense Unicode | 6,800 | 7,133 | 7,097 |
| Mixed text | 13,178 | 9,897 | 12,630 |
| Canada | 45,994 | 46,724 | 98,152 |
| CITM Catalog | 41,247 | 43,259 | 80,951 |
| Twitter | 16,977 | 17,153 | 18,881 |

The six-input geometric mean reached 1.49× plain SIMD and 1.52× the
previous transform. Waiting for consecutive clean blocks gave 1.51×
the previous transform with its fastest ARM64 Wago schedule. The tested
V8 and JavaScriptCore builds favored their existing defaults.

Complete UTF-8 validation on the Ryzen 7 7800X3D, in MiB/s:

| Input | Plain SIMD | Previous transform | x64 Wago default |
| --- | ---: | ---: | ---: |
| ASCII | 40,967 | 41,005 | 75,252 |
| Dense Unicode | 8,161 | 8,091 | 8,282 |
| Mixed text | 15,395 | 15,295 | 13,948 |
| Canada | 44,282 | 44,367 | 91,843 |
| CITM Catalog | 44,391 | 44,433 | 84,711 |
| Twitter | 20,549 | 20,240 | 21,864 |

The Ryzen geometric mean reached 1.39× plain SIMD and 1.39× the
previous transform. The default improved all three complete documents.
The synthetic mixed-text fixture ran 9% slower than plain SIMD.
[Paired samples](ascii-results).

### ASCII probe width and sign test

The ARM64 Wago default now masks the sign bit of the combined vector
and reduces with `v128.any_true`. It keeps the 256-byte probe and the
512-byte retry delay. Probes of 512 and 1,024 bytes were faster on pure
ASCII and slower on Twitter and mixed text.

| Complete input on M4 Wago | Plain SIMD | Previous default | Boolean default |
| --- | ---: | ---: | ---: |
| ASCII | 39,250 | 88,109 | 92,218 |
| Dense Unicode | 6,710 | 7,068 | 7,090 |
| Mixed text | 13,744 | 13,163 | 13,281 |
| Canada JSON | 45,123 | 95,897 | 95,531 |
| CITM Catalog JSON | 42,007 | 81,463 | 81,470 |
| Twitter JSON | 17,284 | 19,169 | 19,383 |

Rates are in MiB/s. The current default reached **1.66× plain SIMD**
across the three complete documents and **1.49×** across all six inputs,
using geometric means. The increase over the previous default was
1.1% across all six.

The recovery experiment keeps the clean first half of a failed probe
and resumes from its end. At 256 bytes with fixed retry, this improved
Twitter by 4–5% on M4 V8 and JavaScriptCore. JavaScriptCore mixed text
fell 17%, and Wago also lost throughput on ASCII-heavy inputs. Recovery
remains opt-in through `AS_SIMD_ASCII_RUNS=recover2`, `recover4`, or
`recheck4`. The last form recomputes the first-half check on a miss.

Use the pinned inputs and [Wago validator runner](../validator#reproduce).
Run these commands from the repository root after building the transform.

```sh
arch=arm64
payloads=build/utf-ascii-payloads
mkdir -p "$payloads"
for file in canada citm_catalog twitter; do
  git -C ../json-as show "05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/$file.min.json" > "$payloads/$file.min.json"
done
for suite in width recovery; do
  export AS_SIMD_ASCII_SUITE="$suite"
  out="build/utf-ascii-$suite"
  sh corpora/utf-as/native-dirty/build-ascii.sh "$arch" "$payloads"
  python3 ~/benchmark-lock.py --wait --owner "as-simd: UTF-8 ASCII $suite" -- \
    sh corpora/utf-as/native-dirty/measure-ascii.sh "$arch" "$payloads" "$UTF_WAGO_RUNNER"
  node corpora/utf-as/packed-words/report.mjs "$out" "$payloads" "$out/results" "ascii-$suite"
done
```

[Width and sign-test samples](width-results), [recovery samples](recovery-results).

### Sharing high nibbles across dirty chunks

The fully dirty arm uses three nibble lookups for each 16-byte chunk.
The current schedule extracts high nibbles after forming the one-byte
lookback and extracts the current high nibbles separately. The
`shared-nibbles` schedule extracts high nibbles before the lookback
shuffle so adjacent chunks can reuse them. The `shared-lookup` schedule
also moves both leading-byte lookups ahead of the shuffle and combines
their results there. The transform recognizes the byte shuffle, nibble masks,
and literal tables from the program. It rewrites consecutive updates with
stable vector inputs when its SIMD instruction estimate decreases. The rewrite
keeps each final check in order, including any side effects or traps.

In an earlier ARM64 V8 capture, both schedules removed six byte
shifts across the full-block and tail paths. The first added eight
fixed shuffles. The second added four table lookups. The six-input
geometric means on M4 Max, in MiB/s, were:

| Runtime | Plain SIMD | Current profile | Shared nibbles | Shared lookup |
| --- | ---: | ---: | ---: | ---: |
| V8 | 29,270 | 39,193 | 38,985 | 38,874 |
| JavaScriptCore | 32,952 | 50,653 | 50,491 | 50,857 |
| Wago | 22,040 | 32,936 | 32,974 | 33,000 |

Wago's shared lookup rose from 7,101 to 7,393 MiB/s on dense Unicode
(+4.1%). V8 fell from 23,022 to 22,144 MiB/s on Twitter (−3.8%) with
that schedule. Both schedules remain opt-in through
`AS_SIMD_UTF8_DIRTY_BLOCKS`. The measurements ran on battery with an
active VM. [Per-input rates](nibble-results/arm64-summary.jsonl),
[raw timings](nibble-results).

Use the pinned utf-as source and json-as inputs at
`05a114f0f7223ee59513ea6c56a856933496fa58` with the same Wago runner
as above. The build compares exact error masks across all 16 dirty-chunk
patterns and checks boundary cases and malformed UTF-8 with Node's oracle.
The independent nibble-window fixture uses other byte permutations and
tables and checks output bytes, ordered side effects, and memory traps.

```sh
atock -t build -- npm run build:transform
arch=arm64
payloads=../json-as/assembly/__benches__/payloads
atock -t test -- node corpora/utf-as/native-dirty/check-nibble-windows.mjs
atock -t build -- sh corpora/utf-as/native-dirty/build-nibbles.sh "$arch" "$payloads"
atock -t bench -d 'as-simd: UTF-8 nibble sharing' -e 5m -- \
  sh corpora/utf-as/native-dirty/measure-nibbles.sh "$arch" "$payloads" "$UTF_WAGO_RUNNER"
node corpora/utf-as/packed-words/report.mjs build/utf-nibble-sharing "$payloads" \
  build/utf-nibble-sharing/results/"$arch" nibbles
```

To compare with the handwritten schedules, extract their tracked transform
build from `67ec827a`. Use the same AssemblyScript compiler for all profiles.

```sh
mkdir -p build/nibble-handwritten
git archive 67ec827a transform/lib | tar -xf - -C build/nibble-handwritten
reference=./build/nibble-handwritten/transform/lib/index.js
atock -t build -- sh corpora/utf-as/native-dirty/build-nibbles.sh "$arch" "$payloads" "$reference"
atock -t bench -d 'as-simd: handwritten nibble schedule comparison' -e 5m -- \
  sh corpora/utf-as/native-dirty/measure-nibbles.sh "$arch" "$payloads" "$UTF_WAGO_RUNNER" nibble-parity
node corpora/utf-as/packed-words/report.mjs build/utf-nibble-sharing "$payloads" \
  build/utf-nibble-sharing/results/"$arch" nibble-parity
```

The structural matcher and the handwritten schedules were within 0.8% of
each other in the six-input geometric means on M4 Max. The rates are MiB/s.

| Runtime | Plain SIMD | Current profile | Automatic nibbles | Handwritten nibbles | Automatic lookup | Handwritten lookup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 30,567 | 41,371 | 41,169 | 41,285 | 40,586 | 40,673 |
| JavaScriptCore | 32,660 | 50,104 | 49,948 | 49,552 | 49,717 | 49,904 |
| Wago | 21,552 | 32,418 | 32,381 | 32,183 | 32,676 | 32,475 |

Automatic lookup improved Wago on dense text by 3.2% and Twitter by 3.0%
relative to its current profile. The Mac was on AC power with a VM active.
The build used AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.0, and Go 1.27.1
for the Wago runner. [Per-input rates and timing samples](nibble-parity-results/arm64).

On the Ryzen 9 5950X guest, the six-input geometric means were within
0.8% of the respective handwritten schedules. Both schedules slowed
JavaScriptCore on mixed text by about 27% compared with the current
profile. Wago gained 3.4% on Canada with automatic nibble sharing.
The rates below are MiB/s.

| Runtime | Plain SIMD | Current profile | Automatic nibbles | Handwritten nibbles | Automatic lookup | Handwritten lookup |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 20,828 | 22,198 | 21,772 | 21,784 | 21,251 | 21,268 |
| JavaScriptCore | 17,134 | 30,223 | 27,438 | 27,453 | 28,008 | 27,805 |
| Wago | 20,279 | 25,073 | 25,139 | 25,063 | 24,847 | 24,897 |

The run used guest CPU 2, AssemblyScript 0.28.21, Node 26.4.0, Bun 1.4.5,
and Go 1.27.4 for the pinned Wago runner. The default builds for all three
runtime profiles matched the previous transform byte for byte on both
hosts. [Per-input rates and timing samples](nibble-parity-results/x64).

The archived ARM64 receipts in `nibble-results` reproduce the historical
capture at commit `87e3d223` with AssemblyScript 0.28.20.

### Fixed-width prefix and mixed ASCII validation

The fixed-width probe validates a 192-byte group of complete two-byte
or three-byte UTF-8 characters. Its SIMD masks check the positions of
lead and continuation bytes. The two-byte path rejects C0 and C1.
The three-byte path sends E0 and ED through the general validator for
their second-byte restrictions. Successful groups end on a 64-byte
validator boundary and leave the original tail padding in place.

The mixed ASCII and two-byte schedule (`latin`) classifies bytes with
SIMD and packs the sign and leading-byte masks into GP words. Shifting
the leading-byte mask one bit gives the expected continuation positions.
The carry check includes the last byte of the previous block, and the
general validator handles longer and malformed sequences.

The in-loop alternatives regressed the seven-document geometric mean.
The mixed ASCII schedule favored Russian HTML on V8 and Wago on both
hosts and on Ryzen JavaScriptCore. On Ryzen V8 it increased Russian HTML
throughput from 5,623 to 7,054 MiB/s, while the seven-document geometric
mean reached 0.965× the current transform.

| Host | Runtime | Fixed-width groups | Mixed ASCII and two-byte |
| --- | --- | ---: | ---: |
| M4 Max | V8 | 0.861× | 0.943× |
| M4 Max | JavaScriptCore | 0.782× | 0.911× |
| M4 Max | Wago | 0.896× | 0.961× |
| Ryzen 9 5950X | V8 | 0.884× | 0.965× |
| Ryzen 9 5950X | JavaScriptCore | 0.782× | 0.914× |
| Ryzen 9 5950X | Wago | 0.799× | 0.917× |

The complete documents are Canada, CITM Catalog, and Twitter JSON,
plus Chinese, Japanese, Korean, and Russian HTML. The synthetic
two-byte and three-byte runs are reported separately. The build checks
that the ASCII grouping survives compilation and compares malformed
inputs, boundary traps, and changes to the exported scratch bytes.

```sh
arch=arm64
runner=build/utf-fixed-validator/runner
atock -t build -- npm run build:transform
atock -t test -- sh corpora/utf-as/native-dirty/build-fixed.sh "$arch"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/utf-as/validator/wago.go
atock -t bench -d 'as-simd: fixed-width validator' -e 7m -- \
  sh corpora/utf-as/native-dirty/measure-fixed.sh "$arch" "$runner/wago"
```

The build uses the HTML fixtures from the nearby utf-as checkout.
Set `UTF_FIXED_DOCS_DIR` to supply another location. Set `arch=x64`
for AMD64. The runners use the pinned json-as payloads and utf-as sources.

#### Guarding the prefix at entry

The ARM64 V8 speed profile checks for a fixed-width prefix before
entering the general validator. The accepted prefix ends on a complete
character and a 64-byte boundary, so the suffix can start with empty
carry state and uses the same tail padding. The fallback function
contains the original validator body, including its grouped ASCII
loop. The same unmodified fallback handles inputs that fail the
entry probe.

M4 Max rates are MiB/s of UTF-8 input. The ratios compare with the
previous as-simd validator in the same capture.

| Runtime | Two-byte text | Three-byte text | Seven-document geometric mean |
| --- | ---: | ---: | ---: |
| V8 | 23,397 (3.22×) | 17,740 (2.44×) | 1.001× |
| JavaScriptCore | 38,838 (3.57×) | 33,395 (3.07×) | 0.968× |
| Wago | 22,035 (3.19×) | 13,053 (1.88×) | 0.986× |

V8 reached 3.90× and 2.96× stock SIMD on the two dense fixtures.
The seven complete documents stayed within 2.3% of the previous V8
profile. JavaScriptCore lost 19% on Russian HTML, and Wago lost 2–3%
on several documents, so their entry paths are available as experiments.

Set `AS_SIMD_UTF8_FIXED_VALIDATE=0` to disable the prefix, or
`AS_SIMD_UTF8_FIXED_VALIDATE=entry-call` to select the guarded
schedule explicitly. Set `UTF_FIXED_ENTRY_ONLY=call` for the guarded
benchmark build, or `UTF_FIXED_ENTRY_ONLY=1` for the earlier inline
entry experiment. Use separate `UTF_FIXED_MODULES` directories for each
build and measurement. The ARM64 V8 build checks that its default
matches the measured module.
[Wasm, raw timings, and fixture hashes for all four captures](fixed-width-results/validation.tar.gz).

#### Sampling mixed ASCII and two-byte documents at entry

The AMD64 V8 speed profile now chooses the mixed ASCII and two-byte
validator through a document probe. For an accessible input of at least
64 KiB, it samples up to seven 128-byte windows. Two windows must each
contain at least 24 non-ASCII bytes and no three- or four-byte leaders.
The probe only chooses a schedule. Every byte still goes through a
validator. The general validator uses its original loop.

On the Ryzen 9 5950X, V8 validated Russian HTML at **6,930 MiB/s**,
up from **5,696 MiB/s** with the prior transform and **5,341 MiB/s**
with stock SIMD. The seven-document geometric mean reached **1.025×**
the prior transform, and the synthetic two-byte fixture reached
**8,839 MiB/s**, or **2.58×** the prior transform. The Russian HTML gain
was 21.5–21.8% across the two timing orders. Chinese HTML reached 0.969×
the prior transform, and the other documents stayed within 2%.

Russian HTML also gained 11% on JavaScriptCore and 20% on Wago. Their
seven-document means reached 0.953× and 1.005× of their controls.
JavaScriptCore lost 12% on Japanese HTML, and Wago lost 9% on Twitter,
so the schedule is opt-in on those engines.

Set `AS_SIMD_UTF8_FIXED_VALIDATE=latin-entry` to select the probe.
For reproduction set `arch=x64` and use `UTF_FIXED_ENTRY_ONLY=latin`
with both the build and measurement commands above. The build checks
the AMD64 V8 default against the explicit profile byte for byte.
[Raw timings, Wasm, and fixture hashes](fixed-width-results/latin-entry-x64.tar.gz).
