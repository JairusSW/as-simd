# SIMD-free validation of complete UTF-8 documents

The transform recognizes the exact utf-as validator and its imported SIMD
helpers. With SIMD disabled it checks complete 64-byte blocks in 64-bit integer
words. Three shifted lookbacks encode which lanes require a continuation.
Packed comparisons reject forbidden leads and the four restricted lead and
continuation pairs. ASCII windows bypass the byte classification.

A checked span is required before the transform can take the packed path.
The original tail still supplies the final validity check, writes to exported
scratch when required, and handles spans where an original memory access can
trap. The shared-memory and memory64 configurations retain the normal
translation.

The corpus compares six scalar schedules with the same input on each host.
The direct baseline translates the unchanged SIMD function through as-simd's
portable intrinsics. The word-local profile additionally enables the existing
generic local, expression and helper lowering. The handwritten library
baseline calls utf-as's own SIMD-free dispatcher. The grouped, sparse and wide
profiles use the new rule. The sparse profile skips ASCII word pairs inside a
dirty block. The wide profile also probes 128-byte ASCII groups at entry.

## Throughput

Initial Twitter JSON sweep in MiB/s, measured from nine samples in each of two opposite
module orders. All scalar columns ran with SIMD disabled.

| Host and engine | Plain SIMD | utf-as handwritten SWAR | Direct as-simd fallback | Automatic packed words |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 15,784 | 7,761 | 59 | 9,148 |
| M4 Max JavaScriptCore | 21,912 | 8,357 | 70 | 9,960 |
| Ryzen V8 | 12,705 | 7,198 | 49 | 5,650 |
| Ryzen JavaScriptCore | 16,625 | 7,511 | 52 | 4,905 |
| Ryzen Wago | 17,615 | 4,868 | 35 | 3,882 |

The ARM64 and portable profiles skip ASCII pairs inside dirty blocks. The
x64 profile also probes the wider ASCII prefix. On Ryzen Wago, the wider
probe improved Canada from 21,574 to 42,883 MiB/s. On M4 V8, the sparse
schedule improved mixed-text throughput from 5,385 to 9,677 MiB/s over
grouped words. The native and handwritten controls use utf-as's public
dispatcher. The direct and optimized fallback builds call the same SIMD
body with its instructions lowered to integer operations.

The comparison builds retain the explicit schedules used in this sweep.
Set `AS_SIMD_UTF8_SWAR_VALIDATION=0` to isolate the original fallback.
[Paired samples](results).

## Tuned deployment profiles

The adaptive schedule uses a wider ASCII probe at entry and resumes it after
a clean block once the cursor has advanced at least 256 bytes since the
previous probe. It also combines each lead and continuation restriction
before reducing the packed error bits. Ryzen JavaScriptCore favors shorter
blocks with the original pair checks. The adaptive schedule is the ARM64
default and the x64 default with V8 or Wago hints. The x64 JavaScriptCore
hint selects the shorter block.

| Host and engine | Twitter prior → selected, MiB/s | CITM Catalog prior → selected, MiB/s |
| --- | ---: | ---: |
| M4 Max V8 | 10,121 → 10,577 | 57,035 → 61,734 |
| M4 Max JavaScriptCore | 10,073 → 10,871 | 51,890 → 54,240 |
| Ryzen V8 | 6,044 → 6,281 | 33,979 → 36,738 |
| Ryzen JavaScriptCore | 5,162 → 5,557 | 23,304 → 29,798 |
| Ryzen Wago | 4,087 → 4,397 | 20,229 → 40,402 |

Across the six fixtures, the selected schedules improved the geometric
mean by 12.2% on M4 V8, 8.1% on M4 JavaScriptCore, 2.7% on Ryzen V8,
6.6% on Ryzen JavaScriptCore, and 17.0% on Ryzen Wago.

On the same Wago runs, the handwritten library reached 43,334 MiB/s on CITM
and 5,171 MiB/s on Twitter. The selected schedule reached 50,038 MiB/s on
Canada, compared with 48,133 for the handwritten library and 45,186 for
plain SIMD. On Ryzen JavaScriptCore the shorter block improved the mixed
fixture from 5,248 to 6,187 MiB/s and reduced Canada throughput from 33,376
to 31,084 MiB/s. The tuning batches used 16 MiB of input per round.
[Schedule sweep](tuning-results), [adaptive comparison](adaptive-results).

## Reusing packed UTF-8 byte classes

`AS_SIMD_UTF8_SWAR_VALIDATION=classify` classifies each packed word once.
The high bits of that word's flag value identify required continuations
within the word. Three low bits record the continuation lanes at the
start of the next word. The dirty path consumes the flags two words at a
time. An ASCII block checks any pending continuation directly. The
restricted lead pairs and the original validator tail use their usual
checks.

In the matched M4 comparison, the schedule lost throughput on dirty text.
Rates are MiB/s of input in the existing deployment schedule and then
`classify`. The last column gives the geometric mean ratio across all
six fixtures.

| Runtime | Dense Unicode | Mixed text | Twitter JSON | All six |
| --- | ---: | ---: | ---: | ---: |
| V8 | 3,284 → 3,086 | 11,408 → 8,694 | 11,995 → 10,683 | 0.922× |
| JavaScriptCore | 3,565 → 2,947 | 11,575 → 8,508 | 12,261 → 10,105 | 0.864× |
| Wago | 2,356 → 1,732 | 7,154 → 4,415 | 8,542 → 5,965 | 0.813× |

The existing defaults stay selected. The host ran on AC with an active
background VM. [Verified rates](classify-results/arm64-summary.jsonl),
[samples and host snapshots](classify-results/arm64.tar.gz),
[build and input hashes](classify-results/manifest.txt).

After the build in the next section, run the matched comparison under the
host lock. It includes plain SIMD, the adaptive packed schedule, and the
three ARM64 deployment schedules.

```sh
sh corpora/utf-as/packed-words/tune.sh "$arch" lookback-build "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 packed classification' -- \
  sh corpora/utf-as/packed-words/tune.sh "$arch" classify "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-word-tuning "$payloads" build/utf-word-tuning/classify classify
```

## A packed path for two-byte UTF-8

`AS_SIMD_UTF8_SWAR_VALIDATION=two-byte` groups four GP words. If any
of the current bytes or the final three bytes of the preceding word
has a three- or four-byte lead prefix, the group uses the general
checks. Otherwise it checks continuation obligations with a packed
XOR and rejects C0/C1. The ASCII path, exact span guard, and original
tail also apply to this schedule.

The comparison builds include native SIMD and the default SWAR
profile for each engine. The inputs include ordinary JSON payloads,
mixed and dense text, and Russian, Chinese, Japanese, and Korean HTML.

On M4 Max, the opt-in schedule produced these input rates in MiB/s.
The last column is the geometric mean over all seven complete documents
relative to the previous SWAR profile.

| Runtime | Russian HTML, SWAR → two-byte | Dense two-byte text, SWAR → two-byte | All documents |
| --- | ---: | ---: | ---: |
| V8 | 7,536 → 12,846 | 3,273 → 10,184 | 1.009× |
| JavaScriptCore | 7,358 → 13,235 | 3,559 → 10,000 | 0.977× |
| Wago | 5,219 → 8,145 | 2,422 → 6,130 | 0.961× |

V8 reached 1.14× native SIMD for Russian HTML and 1.66× native SIMD
for dense two-byte text. Mixed and East Asian text lost throughput
against the existing SWAR profile.
[Raw timings and verified module hashes](two-byte-results/arm64.tar.gz).

The opt-in `two-byte-entry` profile samples up to seven evenly spaced
64-byte windows for documents at least 64 KiB long. It selects the
two-byte schedule after two windows with at least 12 non-ASCII bytes
and no wider lead byte. The sample chooses a validator and does not
skip any input. For this comparison, set
`AS_SIMD_UTF8_TWO_BYTE_MODE=two-byte-entry` for both script actions,
use `out=build/utf-two-byte-entry`, and pass `two-byte-entry` to the
reporter. Both comparisons can use the same Wago runner.

The M4 Max entry-probe measurements use the same SWAR control binaries
as the ungated comparison:

| Runtime | Russian HTML, SWAR → entry (MiB/s) | Dense two-byte text, SWAR → entry (MiB/s) | All documents |
| --- | ---: | ---: | ---: |
| V8 | 7,457 → 12,781 | 3,170 → 10,565 | 1.081× |
| JavaScriptCore | 6,315 → 11,103 | 3,549 → 10,093 | 1.043× |
| Wago | 5,473 → 8,195 | 2,364 → 5,926 | 1.041× |

V8 reached 1.21× native SIMD on Russian HTML and 1.76× on dense two-byte
text. The probe stays opt-in because the synthetic ASCII input lost
4.5% on V8, Chinese HTML lost 6.8% on JavaScriptCore, and Canada JSON
lost 7.5% on Wago.
[Entry-probe timings and verified module hashes](two-byte-results/arm64-entry.tar.gz).

```sh
arch=arm64
out=build/utf-two-byte
atock -t test -- sh -ec 'npm run build:transform
  sh corpora/utf-as/packed-words/two-byte.sh "$1" build
  sh corpora/json-as/digit-runs/build-wago.sh "$2/wago" corpora/utf-as/validator/wago.go
' sh "$arch" "$out"
atock -t bench -d 'as-simd: packed two-byte UTF-8' -e 2m -- \
  sh corpora/utf-as/packed-words/two-byte.sh "$arch" measure "$out/wago/wago"
AS_SIMD_UTF8_FIXED_DOCS="$out/documents" node corpora/utf-as/packed-words/report.mjs \
  "$out" "$out/json/assembly/__benches__/payloads" "$out/results-$arch" two-byte
```

## Reproduce

Use AssemblyScript 0.28.20, the [pinned validator sources](../validator), and
sibling utf-as and json-as checkouts. For Wago, build the existing
[validator runner](../validator/wago.go) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set
`UTF_WAGO_RUNNER` to the runner's path. All three engines pin the
benchmark input in the AssemblyScript heap before calling the validator.
The throughput tests use 1 MiB of source per round plus any partial
document needed to complete the round.

```sh
npm run build:transform
arch=x64
payloads=../json-as/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed UTF-8 validator build' -- \
  sh corpora/utf-as/packed-words/build.sh "$arch" "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed UTF-8 validator comparison' -- \
  sh corpora/utf-as/packed-words/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-fallback "$payloads" build/utf-fallback/complete
```

Use `arm64` on Apple Silicon. The build checks all Unicode scalar values and
65,536 adjacent byte pairs at twelve word and block positions, compares scratch
writes and traps with the direct baseline, and runs the public validator's
malformed-input checks. Pass `corpora/utf-as/packed-words/results` as the report's
last argument to verify the archived measurements against the input and Wasm
hashes.

The tuning build checks the same oracle and compares each deployment hint
with the selected Wasm. Run timing batches independently under the host lock.

```sh
sh corpora/utf-as/packed-words/tune.sh "$arch" build "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 word schedules' -- \
  sh corpora/utf-as/packed-words/tune.sh "$arch" measure "$payloads" "${UTF_WAGO_RUNNER:-}"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: adaptive UTF-8 word scans' -- \
  sh corpora/utf-as/packed-words/tune.sh "$arch" adaptive "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-word-tuning "$payloads" build/utf-word-tuning/results tuning
node corpora/utf-as/packed-words/report.mjs build/utf-word-tuning "$payloads" build/utf-word-tuning/adaptive adaptive
```

## Shared E0 and F0 continuation check

`AS_SIMD_UTF8_PREFIX_PAIR=1` uses a single packed predicate for the E0 and
F0 continuation restrictions in the `pairs`, `adaptive`, and
`adaptive-short` schedules. The preceding byte's bit 4 distinguishes the
two cases and determines which bits to inspect in the next byte.
The ARM64 V8, JavaScriptCore, and Wago profiles and the x64 V8 and Wago
profiles enable the fused predicate at `-O3`. Set `AS_SIMD_UTF8_PREFIX_PAIR=0`
to reproduce the separate checks.

On M4 Max, the fused predicate improved the dense multilingual fixture in
all three runtimes. The table uses MiB/s, with the same adaptive schedule
in both SIMD-free fallback variants.

| Runtime | Dense multilingual | Twitter JSON |
| --- | ---: | ---: |
| V8 | 2,927 → 3,069 | 10,924 → 11,344 |
| JavaScriptCore | 3,145 → 3,325 | 11,249 → 11,729 |
| Wago | 2,100 → 2,180 | 7,481 → 7,639 |

Wago's mixed-text rate fell from 6,382 to 6,278 MiB/s. The raw samples also
include plain SIMD and utf-as's own SIMD-free dispatcher.
[M4 samples and all six fixtures](prefix-results/arm64).

Ryzen Twitter JSON improved from 6,220 to 6,485 MiB/s on V8, from 4,909
to 5,173 on JavaScriptCore, and from 4,402 to 4,758 on Wago. The dense
multilingual fixture gained 5–9% across the three engines. Plain SIMD on
Twitter reached 13,623, 17,470, and 20,038 MiB/s respectively.
[Ryzen samples](prefix-results/x64).

```sh
sh corpora/utf-as/packed-words/tune.sh "$arch" prefix-build "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 prefix pair fusion' -- \
  sh corpora/utf-as/packed-words/tune.sh "$arch" prefix "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-word-tuning "$payloads" build/utf-word-tuning/prefix prefix
```

## Dirty-word lookbacks and ED/F4 fusion

For the ARM64 profiles, V8 loads the two longer lookbacks directly from
the input (`lookback2`), while JavaScriptCore loads all three (`lookback3`).
The first word in each block still reconstructs its lookbacks from
registers. Every extra load is within the span already checked by the
validator. Wago retains the register lookbacks and combines the ED and F4
checks into one packed equality (`upper-pair`). ED and F4 differ by
`0x19`. Bit 4 selects the correction and determines whether bit 4 of
the next byte contributes to its continuation check.

The table shows prior → selected SIMD-free throughput in MiB/s on M4 Max.
Each rate combines two opposite process orders. The host was on AC with
an active background VM. JavaScriptCore's ASCII result varied substantially
between orders, so it is omitted from the table.

| Runtime | Dense multilingual | Mixed text | Twitter JSON |
| --- | ---: | ---: | ---: |
| V8 | 2,988 → 3,222 (+7.8%) | 10,878 → 10,789 (−0.8%) | 11,030 → 11,412 (+3.5%) |
| JavaScriptCore | 3,157 → 3,386 (+7.2%) | 11,030 → 10,966 (−0.6%) | 11,693 → 12,006 (+2.7%) |
| Wago | 2,127 → 2,367 (+11.3%) | 6,299 → 7,026 (+11.5%) | 7,797 → 8,261 (+6.0%) |

Plain SIMD still reached 6,018–7,566 MiB/s on dense multilingual input.
The selected Wago profile reached 74,755 MiB/s on Canada JSON and 58,339
MiB/s on CITM Catalog, or 1.65× and 1.39× plain SIMD in those pairs.
The direct-load schedules reduced Wago's dense throughput by 12–17%.
[All inputs and raw samples](lookback-results/arm64).

The build compares the selected defaults byte for byte with the timed
variants. It also checks complete lead cases for all 256 possible next
bytes at twelve positions, alongside the existing scratch and trap checks.
Use `AS_SIMD_UTF8_SWAR_VALIDATION=adaptive` to compare with the prior
ARM64 profile while retaining E0/F0 fusion.

```sh
arch=arm64
sh corpora/utf-as/packed-words/tune.sh "$arch" lookback-build "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 lookback and prefix schedules' -- \
  sh corpora/utf-as/packed-words/tune.sh "$arch" lookback "$payloads" "$UTF_WAGO_RUNNER"
node corpora/utf-as/packed-words/report.mjs build/utf-word-tuning "$payloads" \
  build/utf-word-tuning/lookback lookback
```

Use the same pinned inputs and Wago revision as above. Extract the raw
archive into the results directory to replay the timings without running
the benchmarks again.
