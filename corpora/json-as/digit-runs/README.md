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

## Reproduce

```sh
npm run build:transform
arch=arm64
node corpora/json-as/digit-runs/build.mjs "$arch"
node corpora/json-as/digit-runs/fixtures.mjs
node corpora/json-as/digit-runs/check.mjs "build/json-digits/$arch/v8"
out=build/json-digits/results/$arch
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON digit runs' -- \
  sh corpora/json-as/digit-runs/measure.sh "$arch" "$out" "$WAGO_STREAM_RUNNER"
node corpora/json-as/digit-runs/report.mjs "$arch" "$out"
```

The build uses json-as main `05a114f0` and AssemblyScript 0.28.20
with the same Binaryen postprocessing as the
[classic comparison](../classic). Rebuild the pinned Wago stream
runner for this suite. The checker exhausts all UTF-16 code units in
the word and vector positions and exercises odd byte spans, malformed
number syntax, and trapping raw spans.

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
