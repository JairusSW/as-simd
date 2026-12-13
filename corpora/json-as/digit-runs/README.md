# SIMD and SWAR JSON digit scanning

The checked json-as cursor scans UTF-16 digits four at a time with
packed integer arithmetic. The experimental `hybrid` schedule retains
that probe, checks that the next 16 bytes fit in memory, then checks
eight more digits with SIMD. It extracts the lane mask only on a hit.
`hybrid-mask` extracts the lane mask before deciding whether to continue.
The handwritten alternative tries SIMD first. All three schedules
retain the original scalar handling at the end of the span.

## Complete-document syntax validation

The following rates are MiB/s of UTF-16 input. JavaScript comparisons
use separate pairs against the same prior transform. Wago rotates all
profiles in one process per order. This harness exports the checked
cursor used by `JSON.validate`.

| M4 Max | Prior transform | Hybrid | Handwritten SIMD |
| --- | ---: | ---: | ---: |
| V8, Canada minified | 3,137 | **4,040** | 3,370 |
| V8, Canada pretty | 3,867 | **4,706** | 3,831 |
| V8, mixed numbers | 3,313 | **3,962** | 2,867 |
| V8, long integers | 5,338 | 8,231 | **8,273** |
| JavaScriptCore, long integers | 9,971 | 11,020 | **14,252** |
| Wago, Poet | 5,361 | **5,898** | 5,330 |

The hybrid reached **1.29×** the prior transform on Canada minified
and **1.54×** on the long-integer array in V8. On JavaScriptCore,
the two hybrid schedules stayed close to the prior transform on the
four real documents. Wago gained 10% on Poet and lost 2–3% on the two
Canada layouts. The M4 ran on battery with background VM activity.
[Per-fixture rates](results/arm64-summary.jsonl), [raw timings](results/arm64.tar.gz).

## Full classic modules on V8

The follow-up compiled the complete parse, serialize, and validate
exports together. Each arrow gives MiB/s of source UTF-8 bytes from a
separate pair.

| Validation input | json-as main → hybrid | Prior as-simd → hybrid |
| --- | ---: | ---: |
| Canada minified | 1,915 → **2,095** | 1,582 → **2,108** |
| Canada pretty | 2,269 → **2,351** | 1,897 → **2,350** |
| Poet minified | 8,016 → 7,956 | 7,539 → **8,016** |
| Twitter minified | 3,610 → **3,770** | 3,895 → 3,829 |

Against prior as-simd, typed parsing and owned serialization stayed
within 2.5% on these four layouts. The capture ran on battery with an
active background VM. The ARM64 V8 speed profile selects `hybrid` for
the pinned json-as digit scanner. The defaults match the captured Wasm
byte for byte. Set `AS_SIMD_JSON_DIGITS=0` to compare with the previous
profile, or set it to `hybrid-mask` to try the alternate schedule.
[Full-module rates](results/classic-v8-summary.jsonl),
[full-module raw timings](results/classic-v8.tar.gz).

## Streaming long digit runs

Two opt-in schedules keep the initial SWAR probe and the first SIMD
block. After those pass, they check the remaining memory span once.
`AS_SIMD_JSON_DIGITS=stream` then checks eight UTF-16 code units per
iteration. `AS_SIMD_JSON_DIGITS=narrow-run` saturates two eight-lane
vectors to one byte vector and checks sixteen code units per iteration.
Narrowing keeps ASCII digits intact and maps other code units outside
the digit range. The packed loop handles short tails and spans that
extend beyond linear memory, preserving the original fault order.

The M4 Max screen measured the complete syntax validator on an array of
long integers. Rates are MiB/s of UTF-16 input. The hybrid rates shown
are paired with `narrow-run`. Each other JavaScript rate comes from its
own hybrid pair.

| Engine | json-as main | Handwritten SIMD | Hybrid | Eight lanes | Sixteen lanes | Sixteen / hybrid |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| V8 | 5,568 | 8,730 | 9,858 | 10,960 | **12,808** | 1.30× |
| JavaScriptCore | 10,046 | 14,141 | 11,082 | 12,617 | **14,398** | 1.30× |
| Wago | 9,002 | 10,429 | 9,900 | 9,978 | **12,305** | 1.24× |

The sixteen-lane schedule lost 24–32% on minified Canada and 20–28% on
mixed numbers versus hybrid. Both directions of the paired run showed
these losses and the long-integer gains. Canada and mixed numbers have
digit runs long enough to reach the streaming check, but neither fixture
has a run of 28 digits, the minimum needed to consume a complete
sixteen-lane block after the twelve-digit probe. Both schedules remain opt-in.
The laptop ran on AC power with active Docker and Spotlight processes.
These rates are screening results.
[Per-fixture rates](results/arm64-streams-summary.jsonl) ·
[Raw timings and host snapshots](results/arm64-streams.tar.gz).

## Reproduce

```sh
npm run build:transform
arch=arm64
node corpora/json-as/digit-runs/build.mjs "$arch"
node corpora/json-as/digit-runs/fixtures.mjs
node corpora/json-as/digit-runs/check.mjs "build/json-digits/$arch/v8"
sh corpora/json-as/digit-runs/build-wago.sh build/json-digits
out=build/json-digits/results/$arch
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON digit runs' -- \
  sh corpora/json-as/digit-runs/measure.sh "$arch" "$out" build/json-digits/wago
node corpora/json-as/digit-runs/report.mjs "$arch" "$out"
```

The build uses json-as main `05a114f0` and AssemblyScript 0.28.20
with the same Binaryen postprocessing as the
[classic comparison](../classic). The Wago builder uses the pinned
revision from the local Wago checkout. Set `WAGO_DIR` if the checkout
is elsewhere. The checker exhausts all UTF-16 code units in the word
and vector positions and exercises odd byte spans, malformed number
syntax, and trapping raw spans.

For the streaming sweep, set `AS_SIMD_JSON_DIGIT_RUN_SWEEP=1` on the
build, fixture, measurement, and reporting commands. Use the
`build/json-digit-streams` directory, and pass
`plain control hybrid stream narrow-run hand` after the directory
when invoking `check.mjs`. The sweep compares both streaming profiles
with `hybrid`, plain json-as, the transform without digit scheduling,
and handwritten SIMD.

For the full-module comparison, first prepare the
[classic baseline and prior transform](../classic) with
`AS_SIMD_JSON_DIGITS=0`, then run:

```sh
sh corpora/json-as/digit-runs/classic-v8.sh build
sh corpora/json-as/digit-runs/classic-v8.sh verify-default
out=build/json-digits/classic-v8
python3 ~/benchmark-lock.py --wait --owner 'as-simd: classic digit runs' -- \
  sh corpora/json-as/digit-runs/classic-v8.sh measure "$out"
node corpora/json-as/digit-runs/report-classic-v8.mjs "$out"
```
