# SIMD and SWAR JSON digit scanning

The checked json-as cursor scans UTF-16 digits four at a time with
packed integer arithmetic. The experimental `hybrid` schedule retains
that probe, checks that the next 16 bytes fit in memory, then checks
eight more digits with SIMD. It extracts the lane mask only on a hit.
`hybrid-mask` extracts the lane mask before deciding whether to continue.
The handwritten alternative tries SIMD first. All three schedules
retain the original scalar handling at the end of the span.

The optimizer matches the packed subtraction, bias, first failing lane,
and cursor updates directly. These schedules also apply to independent
AssemblyScript scans with the same arithmetic and access pattern.
[Buildable interval fixtures](../../first-match#packed-interval-scans).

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
active background VM. The ARM64 V8 speed profile used `hybrid` in this
capture. Set `AS_SIMD_JSON_DIGITS=hybrid` to replay it, `0` to disable
digit scheduling, or `hybrid-mask` to try the alternate schedule.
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
atock -t bench -d 'as-simd: JSON digit runs' -- \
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

## Page-bounded digit scans

A successful four-unit GP probe establishes that the page containing
its last byte is mapped. A following SIMD load can rely on that proof
if its full byte range fits in the same 64 KiB page and within the
declared input. The scanner resumes its original four-unit loop at
page seams. This preserves first-delimiter positions and trap order
on raw input, including declared spans that extend beyond memory.

`page` checks eight UTF-16 units at a time. `page-pair` narrows
two vectors together and checks sixteen units, with a single
eight-unit probe when the wide load cannot fit. Their `-once`
variants attempt a single SIMD probe per pass through the original
GP loop. The checker exercises every UTF-16 code point at selected
positions, every byte alignment immediately before a page seam, and
JSON number grammar.

On M4 Max, the looped sixteen-unit schedule reached **13,012 MiB/s
on V8, 13,110 MiB/s on JavaScriptCore, and 12,159 MiB/s on Wago**
for the synthetic long-integer document. That was **1.32×, 1.17×,
and 1.22×** the current hybrid schedule. The same loop fell to
0.75–0.83× on minified Canada. [Per-fixture rates](results/arm64-pages-summary.jsonl),
[raw timings and host snapshots](results/arm64-pages.tar.gz).

A single eight-unit page probe avoided the loop's regression.
Rates below are MiB/s of UTF-16 input, comparing the hybrid schedule
with `page-once`. Wago rotates all variants within a process. The
JavaScript numbers come from paired comparisons in opposite orders.

| Validation input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada minified | 4,311 → 4,609 | 4,511 → 4,588 | 3,609 → 3,615 |
| Canada pretty | 4,800 → 4,941 | 5,429 → 5,459 | 4,158 → 4,204 |
| Twitter minified | 6,596 → 6,823 | 7,222 → 7,470 | 4,356 → 4,336 |
| Mixed numbers | 4,033 → 4,064 | 3,957 → 4,345 | 3,653 → 3,655 |
| Long integers | 9,971 → 10,300 | 10,951 → 11,118 | 9,725 → 9,861 |

Poet changed by at most 1.6% in either direction. A single
sixteen-unit probe still regressed both Canada layouts. The M4 Max
ran on AC with a VM and Spotlight indexing active.
[Per-fixture rates](results/arm64-page-probes-summary.jsonl),
[raw timings and host snapshots](results/arm64-page-probes.tar.gz).

Use the same build, checker, and measurement commands above with
`AS_SIMD_JSON_DIGIT_RUN_SWEEP=pages` and `root=build/json-digit-pages`
for the looped schedules. Use `AS_SIMD_JSON_DIGIT_RUN_SWEEP=probes`
and `root=build/json-digit-page-probes` for the single probes.
Pass the relevant profile names explicitly to `check.mjs`.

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
out=build/json-digits/classic-v8
atock -t bench -d 'as-simd: classic digit runs' -- \
  sh corpora/json-as/digit-runs/classic-v8.sh measure "$out"
node corpora/json-as/digit-runs/report-classic-v8.mjs "$out"
```

### Classic models with the single page probe

The V8 ARM64 speed profile selects `page-once` by matching the
packed interval scan's operations and repeated lane constants. The
matcher also handles renamed byte, halfword, and word scans. It probes
one SIMD vector only after a successful packed-word read proves that
the next 16 bytes fit in a mapped page.

The pinned scanner and all three Classic model modules rebuilt
byte for byte against the preceding filename-based implementation
with the same toolchain. The models passed validation, the typed
oracle, and exact serialized output checks for all four layouts.
[General scan fixtures and checks](../../first-match/README.md).

The earlier performance capture below ran the Classic validation,
parse, and serialization entry points on the actual typed models.
Validation rates count source UTF-8 bytes. Each arrow gives a
separately paired comparison.

| Layout | json-as main → page probe | Hybrid → page probe |
| --- | ---: | ---: |
| Canada minified | 1,929 → **2,295 MiB/s** | 2,179 → **2,297 MiB/s** |
| Canada pretty | 2,303 → **2,558 MiB/s** | 2,491 → **2,550 MiB/s** |
| Poet minified | 8,002 → **7,427 MiB/s** | 6,879 → **6,974 MiB/s** |
| Twitter minified | 3,717 → **4,045 MiB/s** | 3,998 → **4,016 MiB/s** |

Typed parse stayed within 2.1% of hybrid on all four layouts.
Twitter owned serialization measured 6.5% slower than hybrid
in this batch. Disassembling the two modules showed one changed
function, outside the 47 function bodies reachable by direct calls
from the serializer. The model checks verified exact serialized
bytes and used the upstream model oracle. [Full-module rates](results/classic-v8-page-once-summary.jsonl),
[raw samples and host snapshots](results/classic-v8-page-once.tar.gz).

```sh
sh corpora/json-as/digit-runs/classic-v8.sh build
export AS_SIMD_CLASSIC_DIGIT_VARIANT=page-once
sh corpora/json-as/digit-runs/classic-v8.sh build
sh corpora/json-as/digit-runs/classic-v8.sh verify-default
out=build/json-classic/digit-page-once-results
atock -t bench -d 'as-simd: classic JSON page probe' -e 3m -- \
  sh corpora/json-as/digit-runs/classic-v8.sh measure "$out"
node corpora/json-as/digit-runs/report-classic-v8.mjs "$out"
```

## Ryzen 5950X page probes

The x64 screen ran complete syntax validation on four json-as
documents and two generated numeric arrays. The table gives MiB/s of
UTF-16 input in the matched hybrid and paired-page schedules.

| Input | V8 hybrid → paired | JavaScriptCore hybrid → paired | Wago hybrid → paired |
| --- | ---: | ---: | ---: |
| Canada minified | 3,428 → 3,911 | 3,428 → 3,786 | 2,486 → 2,934 |
| Canada pretty | 3,827 → 4,351 | 3,937 → 4,136 | 2,830 → 3,207 |
| Long integers | 7,789 → 10,436 | 8,658 → 10,341 | 5,852 → 7,625 |
| Mixed numbers | 3,452 → 3,513 | 3,396 → 3,229 | 2,557 → 2,512 |

The x64 Wago speed profile uses the paired-page probe. Its prior
default compiled to the same Wasm as stock json-as, and the new
default compiled to the same Wasm as the paired profile measured
here. Wago improved over the prior default in both orders on all
six inputs. The combined increase ranged from 2% on Twitter to 45%
on long integers. The JavaScriptCore mixed-number result was 5%
below hybrid, and the x64 JavaScript profiles retain their existing
defaults.

The capture used json-as `05a114f0`, AssemblyScript 0.28.21,
Binaryen 130, and Wago `227dfd64`, with a pinned CPU on Ryzen.
To reproduce, set `AS_SIMD_JSON_DIGIT_RUN_SWEEP=probes` for the
build, fixture, measurement, and report commands above. Use
`arch=x64`, an AMD64 Linux Wago runner, and
`build/json-digit-page-probes` as the build root. Extract the samples
and pass their directory to the report command to verify replay.
[Ryzen samples](results/x64-page-probes.tar.gz) ·
[All rates](results/x64-page-probes-summary.jsonl).

## Delayed one-shot probe screening (ARM64)

We tried delaying `page-once` until two clean packed words had passed,
using a local boolean initialized before the scan loop. This preserved
the exhaustive digit, page-seam, and trap checks, but the extra branch
was costly. In a paired, forward/reverse screening run on an M4 Max,
the geometric mean of six document inputs relative to `hybrid` was:

| Engine | `page-once` | delayed probe |
| --- | ---: | ---: |
| V8 | 1.026× | 0.922× |
| JavaScriptCore | 1.032× | 0.940× |

The delayed probe ranged from 0.862× to 0.996× on V8 and from 0.856×
to 1.040× on JavaScriptCore. It was rejected; `page-once` remains the
ARM64 V8 profile. This screening used the digit-run corpus pinned to
json-as `05a114f0` and did not qualify full json-as modules.
