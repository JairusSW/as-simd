# SIMD JSON structural scans with carried escape parity

This corpus uses the public `JSON.Util.scanValueEnd` from json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. It times finding the end of
one complete JSON value. The measured operation includes scanning every
input code unit through the closing root and excludes typed model construction.

## Structural recognition

The default scheduler proves the packed event masks, quote state, escape
parity, and ordered exits from the AssemblyScript scanner. It accepts
renamed functions and locals, inline or imported constants, and both
address forms for bounded wide loads. The SIMD-free lowering also proves
the narrow mask reads before replacing them with GP words. The
[standalone scan](standalone.ts) exercises the same optimization outside
json-as.

The pinned public scanner rebuilt byte-for-byte for six native and six
SIMD-free profiles with AssemblyScript 0.28.21. These comparisons cover
V8, JavaScriptCore, and Wago profiles on ARM64 and AMD64. The existing
benchmarks still apply to those unchanged binaries wherever their build
hashes match. The optional half-window prologue now retains the original
load cadence when an input cursor wraps to zero and the supplied span
extends beyond memory.

[Verified profile hashes](structural-matcher-defaults.json).

```sh
atock -t test -- sh -ec '
  npm run build:transform
  node corpora/json-as/structural/check-structural-matcher.mjs
  JSON_STRUCTURAL_BUN="$(command -v bun)" node corpora/json-as/structural/qualify-matcher.mjs
  for module in build/json-structural-matcher/*-words.wasm build/json-structural-shape/default-words.wasm; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$module"
  done
'
```

The native and SIMD-free AMD64 profiles also returned the exact root ends
for Canada, CITM Catalog, and Twitter in Wago
`40aa8e2f4d6be40040bc2dca142cf85482c389a0`. Build the checker using the
[pinned Wago build script](../digit-runs/build-wago.sh) with
`corpora/json-as/structural/check-wago.go` as the driver. Pass it the
`build/json-structural-matcher` module directory followed by the three
`.min.json` fixture paths from the pinned json-as revision.

## Generic lane-equality folding on complete documents

The lane-equality comparison holds all other as-simd rules fixed. It
checks the three complete documents below and two synthetic arrays.
These are the two-order ratios over the matched transform control for
the full equality rule.

| Host | Runtime | Canada | CITM Catalog | Twitter |
| --- | --- | ---: | ---: | ---: |
| M4 Max | V8 | 1.030× | 1.005× | 1.002× |
| M4 Max | JavaScriptCore | 0.999× | 0.987× | 1.001× |
| M4 Max | Wago | 0.998× | 0.874× | 0.992× |
| Ryzen 5950X | V8 | 0.994× | 0.993× | 0.995× |
| Ryzen 5950X | JavaScriptCore | 1.005× | 0.997× | 0.988× |
| Ryzen 5950X | Wago | 0.997× | 1.004× | 0.999× |

On M4 Max Wago, the folded CITM scan dropped from 12,674 to 11,081 MiB/s.
The new rule changed the terminator scan's three equality comparisons.
The default now keeps that comparison shape on ARM64 Wago, and the
resulting scanner is byte-identical to the matched control.
On Ryzen Wago, the matched as-simd control already trailed stock SIMD on
CITM and Twitter. Folded throughput on those inputs remained within
0.4% of that control. [M4 receipts](results/lane-equality-arm64.tar.gz) ·
[Ryzen receipts](../../utf16-classes/structural-ryzen.tar.gz).

```sh
arch=arm64
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
modules=build/json-structural/lane-equality/$arch
inputs=build/json-structural/input
runner=build/json-structural/lane-runner
atock -t build -- node corpora/json-as/structural/build.mjs "$arch" lane-equality
JSON_STRUCTURAL_SWEEP=lane-equality node corpora/json-as/structural/fixtures.mjs
atock -t test -- node corpora/json-as/structural/check.mjs build/json-structural/oracle.wasm "$modules"/*/*.wasm
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$runner" corpora/utf-length/swar-runs/wago.go "$revision"
atock -t bench -d 'as-simd: complete documents with lane folding' -e 3m -- \
  sh corpora/json-as/structural/measure-lane-equality.sh "$modules" "$inputs" "$modules/results" "$runner/wago" "$revision"
node corpora/json-as/structural/report-lane-equality.mjs "$arch" "$modules" "$inputs" "$modules/results" "$revision"
```

### AMD64 Wago pass isolation

The Wago comparison separates generic Binaryen preparation, individual
as-simd pass switches, and parser-level structural schedules. Several
switches emit the same module. The manifest records exact Wasm hashes
and aliases so that identical variants share a timing sample.

On Ryzen 9 5950X, exposure alone reduced CITM and Twitter to 0.86×
and 0.83× stock SIMD in the initial capture. Disabling grouped scans
left both near those rates. Applying late bracket classification before
the compiler's ordinary optimization recovered the losses. In the
follow-up, adding as-simd's generic cleanup to that source schedule
reduced CITM from 11,155 to 7,036 MiB/s and Twitter from 10,414 to
6,382 MiB/s.

The two captures below compare the reproduced late-classification
schedule against stock SIMD and the preceding as-simd AMD64 Wago
profile. Rates are in MiB/s of complete UTF-16 documents.

| Document | Initial stock → late | Follow-up stock → late | Follow-up previous profile → late |
| --- | ---: | ---: | ---: |
| Canada | 9,336 → 12,178 | 10,401 → 13,838 | 11,107 → 13,838 |
| CITM Catalog | 5,494 → 8,763 | 7,686 → 11,155 | 5,324 → 11,155 |
| Twitter | 8,872 → 10,027 | 9,318 → 10,414 | 7,649 → 10,414 |

CITM and Canada gained in both module orders in each capture. In the
Twitter follow-up, the two stock-relative ratios were 0.98× and 1.27×.
[Verified Ryzen samples for both captures](results/wago-x64-preparation.tar.gz).

```sh
out=build/json-structural/wago-x64-schedules
inputs=build/json-structural/input
runner=build/json-structural/lane-runner/wago
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
atock -t build -- node corpora/json-as/structural/build-wago-x64.mjs "$out"
atock -t test -- node corpora/json-as/structural/check.mjs build/json-structural/oracle.wasm "$out"/*.wasm
profiles=$(jq -r '[.modules[] | select(.sameAs == null) | .name] | join(" ")' "$out/modules.json")
mkdir -p "$out/results"
atock -t bench -d 'as-simd: Wago structural pass isolation' -e 3m -- sh -eu -c '
  for order in forward reverse; do
    "$1" "$2" "$3" "$order" "$4" $5 > "$2/results/$order.jsonl"
  done
' sh "$runner" "$out" "$inputs" "$revision" "$profiles"
node corpora/json-as/structural/report-wago-x64.mjs "$out" "$inputs" "$out/results" "$revision"
```

Pass `followup` after the output directory to build the follow-up profiles
and the mixed-module check. The AMD64 Wago speed profile selects the
late scanner when it recognizes the loop shape. The optimizer isolates just
those scanner functions while it rewrites the rest of the module. The
default reproduces the measured late-source Wasm byte for byte. The
mixed-module check verifies the independent grouped scans and the JSON
scanner's boundary behavior. The 24-program AMD64 cohort also rebuilt
byte for byte across its native and SIMD-free profiles.

The installed scanner normally takes a scalar event path when a SIMD
window contains backslashes. The `escapes` variant computes the positions
after odd backslash runs with two independent word additions, then applies
the carried quote parity. A quote that looks escaped outside a string retains
the original ordered event checks. The `bits` variant also counts opening and
closing brackets directly from the packed lane masks when the root cannot
close in that window. It checks events in order when an early return is possible.

## M4 Max

Each cell is the previous transform and the four-vector `bits` schedule,
in MiB/s of UTF-16 input.

| Complete document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 10,175 → 14,575 | 13,862 → 14,027 | 10,331 → 13,888 |
| CITM catalog | 6,864 → 13,160 | 10,286 → 12,860 | 7,856 → 9,796 |
| Twitter | 14,206 → 15,449 | 15,757 → 16,037 | 12,526 → 12,087 |

For the JavaScript runtimes, each cell below gives plain SIMD / json-as's own
SIMD-free SWAR scanner / automatic SIMD + SWAR, in MiB/s. Each profile was measured
against the previous transform in two fresh processes with opposite module
orders.

| Input | V8 | JavaScriptCore |
| --- | ---: | ---: |
| Canada | 10,431 / 4,461 / 14,575 | 13,753 / 4,975 / 14,027 |
| CITM catalog | 7,051 / 3,178 / 13,160 | 10,359 / 3,800 / 12,860 |
| Twitter | 14,616 / 4,444 / 15,449 | 16,016 / 4,786 / 16,037 |
| Escape-heavy array | 4,219 / 4,073 / 11,338 | 7,290 / 4,423 / 10,733 |
| Bracket-heavy array | 4,224 / 2,852 / 9,631 | 6,580 / 3,052 / 6,880 |

On the escape-heavy synthetic array, the candidate reached 2.73× on V8,
1.51× on JavaScriptCore, and 1.51× on Wago. The bracket-heavy synthetic
array reached 2.49×, 1.04×, and 1.10×, respectively.
[Raw M4 samples](results/arm64).

The initial ARM64 V8 and JavaScriptCore profiles selected `bits` at `-O3`.
Set `AS_SIMD_JSON_STRUCTURAL=0` to disable the rule or use `escapes` or
`bits` to force either schedule. The hand and automatic builds match
byte-for-byte with the same optimizer profile.

## Ryzen 7 7800X3D

Each cell below is plain SIMD / json-as SWAR / opt-in SIMD + SWAR, in
MiB/s of UTF-16 input.

| Complete document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 15,962 / 4,467 / 17,394 | 18,151 / 3,628 / 21,543 | 13,273 / 3,452 / 18,275 |
| CITM catalog | 12,170 / 3,635 / 14,248 | 12,497 / 3,493 / 15,834 | 9,085 / 3,043 / 8,737 |
| Twitter | 17,975 / 4,851 / 15,566 | 21,342 / 4,698 / 20,746 | 14,802 / 3,942 / 9,622 |

The opt-in build also improved the escape-heavy array from 7,404 to 9,872
MiB/s on V8 and from 8,945 to 10,490 MiB/s on JavaScriptCore against plain
SIMD. The previous transform on Wago reached 6,356 MiB/s on CITM and 10,600
MiB/s on Twitter. The candidate improved on that control for CITM, while
plain SIMD had the highest rate on those two documents. The x64 defaults
keep their prior schedules. [Raw Hub samples](results/x64).

## Packed depth bounds

`AS_SIMD_JSON_STRUCTURAL=depth` starts from the SIMD mask scanner. When a
window has at least eight closing brackets and the current depth could
reach zero, it counts brackets in groups of eight using packed integer
operations. For each group it assumes the closes come first. That bound
lets the scanner skip groups that cannot close the root and resume the
exact event loop at the first possible close.

On M4 Max, both measurement orders gave the following ratios against the
existing `bits` schedule. The capture ran on AC power with background VM
and desktop activity. Small differences near parity should be read in
that context. [Raw samples](results/depth-arm64).

| UTF-16 input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 1.00× | 1.00× | 1.01× |
| CITM Catalog | 1.00× | 1.01× | 0.92× |
| Twitter | 1.03× | 1.00× | 0.98× |
| Escaped strings | 1.02× | 0.99× | 1.00× |
| Dense brackets | 0.77× | 0.99× | 0.99× |

The schedule remains opt-in. Its correctness checks cover dense brackets,
root ends at every lane offset, malformed quotes, and memory traps. Pass
`depth` as the build stage and set `JSON_STRUCTURAL_SWEEP=depth` for the
capture and report commands below. The capture uses the Wago runner
built from the updated `wago.go`.

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with dependencies
installed. Set `JSON_AS_DIR` to use another checkout. The build stages the
pinned revision without writing to that checkout. Build the
[Wago stream runner](../../stream-order#reproduce) against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
arch=arm64
out=build/json-structural
node corpora/json-as/structural/build.mjs "$arch" auto
node corpora/json-as/structural/fixtures.mjs
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$out/$arch/v8/plain.wasm" "$out/$arch/v8/auto-escapes.wasm" "$out/$arch/v8/auto-bits.wasm"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: structural JSON scans' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/results" "$WAGO_STREAM_RUNNER"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/results"
```

Use `arch=x64` on Hub. The `auto` build verifies emission against the
handwritten variants and checks the default profile. The compatibility
check covers 65,536 slash patterns with both carry states, malformed
quotes, slash runs crossing 64-unit boundaries, root exits, and traps.
The SIMD-free build validates with both SIMD and relaxed SIMD disabled.

## Escape arithmetic and bracket classification experiments

After the baseline build, run `build.mjs "$arch" experiments` to add three
handwritten variants. `subtract` replaces the two additions for escaped
followers with a single subtraction. `classify` folds braces and brackets
together and extracts separate opening and closing masks. `compact`
combines both changes. The checker validates both escape algorithms against
an independent scalar implementation and compares all three scanners with
plain SIMD.

The experiment build also produces `polyfill.wasm`. Its public dispatcher
forces the original SIMD scanner through the as-simd fallback with Wasm SIMD
disabled. The fallbacks and automatic schedules use the same SIMD scanner
source. The separate `swar.wasm` profile dispatches to json-as's own SWAR source.

On M4 Max battery power, the boxed fallback scanned CITM at 62 MiB/s on V8,
74 MiB/s on JavaScriptCore, and 52 MiB/s on Wago. Their paired plain SIMD rates
were 7,126, 9,741, and 7,482 MiB/s. Separating the opening and closing masks
improved Canada from 14,597 to 16,198 MiB/s on V8 and from 14,036 to 14,904
MiB/s on JavaScriptCore, while Twitter fell from 15,883 to 14,926 MiB/s
and from 16,295 to 14,226 MiB/s. The native SIMD defaults stayed with the
previous schedule. [Mask samples](results/arm64-experiments),
[boxed fallback samples](results/arm64-polyfill).

On Ryzen, separate opening and closing masks changed V8's Canada rate from
16,697 to 23,578 MiB/s and CITM from 14,261 to 16,300 MiB/s against the
existing opt-in `bits` schedule. JavaScriptCore went from 15,888 to 19,292
MiB/s on CITM and from 20,801 to 19,169 MiB/s on Twitter. Wago went from
18,117 to 19,853 MiB/s on Canada and from 9,682 to 8,832 MiB/s on Twitter.
[Ryzen mask samples](results/x64-experiments).

Set `AS_SIMD_JSON_STRUCTURAL=classify` to select the separate bracket masks
automatically. The `classify` build stage checks the automatic module against
the handwritten variant.

```sh
node corpora/json-as/structural/build.mjs "$arch" experiments
node corpora/json-as/structural/build.mjs "$arch" classify
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$out/$arch/v8/plain.wasm" "$out/$arch/v8/bits.wasm" "$out/$arch/v8/subtract.wasm" \
  "$out/$arch/v8/classify.wasm" "$out/$arch/v8/compact.wasm"
export JSON_STRUCTURAL_SWEEP=experiments
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON escape and bracket experiments' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/experiments" "$WAGO_STREAM_RUNNER"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/experiments"
```

Set `JSON_STRUCTURAL_SWEEP=polyfill` and choose a separate output directory
to compare the SIMD-free lowering directly with plain SIMD. Pass a fixture
name such as `citm_catalog` after the Wago runner path to capture one document.
Use `node corpora/json-as/structural/check.mjs "$out/oracle.wasm" --managed` with the plain and polyfill Wasm
paths to check in-bounds scans with pinned runtime buffers. The boxed vector
fallback allocates and can grow linear memory. A differential edge case
showed such growth turning a native out-of-bounds trap into a zero result
when the supplied length extended past the original end of memory.

## Allocation-free SWAR lowering

The transform selects the word schedule at `-O3` for the recognized scanner
when compiling without Wasm SIMD. Use `AS_SIMD_JSON_STRUCTURAL=words` to
enable it explicitly or `AS_SIMD_JSON_STRUCTURAL=0` to compare the boxed
fallback. The word schedule reads four UTF-16 units per integer word and packs
exact quote, backslash, opening, and closing masks. The scanner combines
these masks across a 64-unit window, carries escape parity, and visits
events in order when the root could close. The short quoted-value and
scalar-value loops also use word loads.

The corpus forces the same public dispatcher to select the SIMD source in
both fallback builds. Check the word lowering against plain SIMD with the
unpinned memory-edge tests, including overlong supplied spans. The checker
also compares all 65,536 UTF-16 values at each of the four classifier lanes.

The M4 Max AC-power run measured plain SIMD → allocation-free SWAR in MiB/s
of UTF-16 input.

| Complete document | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 10,412 → 4,743 | 13,935 → 3,933 | 10,809 → 2,357 |
| CITM catalog | 6,980 → 4,354 | 10,302 → 3,651 | 7,869 → 2,226 |
| Twitter | 14,443 → 4,410 | 15,845 → 3,710 | 12,897 → 2,286 |

[Raw samples](results/arm64-words).

The paired AC-power CITM run compared the two SIMD-free builds directly.

| Runtime | Boxed polyfill | Packed words | Throughput ratio |
| --- | ---: | ---: | ---: |
| V8 | 63 MiB/s | 4,320 MiB/s | 68.9× |
| JavaScriptCore | 75 MiB/s | 3,658 MiB/s | 48.5× |
| Wago | 53 MiB/s | 2,189 MiB/s | 41.7× |

[Raw paired samples](results/arm64-word-pair).

On Ryzen, the allocation-free fallback scanned CITM at 2,151 MiB/s on V8,
2,002 MiB/s on JavaScriptCore, and 1,765 MiB/s on Wago. The paired plain SIMD
rates were 12,029, 12,398, and 9,114 MiB/s respectively.
In a separate run, the boxed fallback reached 51, 54, and 41 MiB/s.
[Ryzen word-scan samples](results/x64-words),
[Ryzen boxed fallback samples](results/x64-polyfill).

```sh
node corpora/json-as/structural/build.mjs "$arch" words
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$out/$arch/v8/plain.wasm" "$out/$arch/v8/words.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$out/$arch/v8/words.wasm"
export JSON_STRUCTURAL_SWEEP=words
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON packed word scans' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/word-rates" "$WAGO_STREAM_RUNNER"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/word-rates"
```

Use `JSON_STRUCTURAL_SWEEP=words-vs-polyfill` with a separate output directory
to compare the two SIMD-free builds directly.

### Joint packing of the four classes

`AS_SIMD_JSON_STRUCTURAL=words-packed` gathers the quote, backslash, opening,
and closing masks with one multiplication per 64-bit input word. It packs
the masks into four nibbles and extracts each class when the scanner needs
it. The generated ARM64 profile contains 37 `i64.mul` instructions, down
from 69 with the separate gathers. The fit is exact for all UTF-16 inputs,
including unpaired surrogates.

On M4 Max, V8 gained 9.8–14.3% against the separate gathers across the
five fixtures. Twitter rose from 4,489 to 5,081 MiB/s of UTF-16 input.
The same Wasm gained 3.5–7.4% on Wago and ranged from −3.7% to +0.4%
on JavaScriptCore. ARM64 V8 selects this SIMD-free schedule at `-O3`.
Its default module matches the measured build byte for byte. The host
ran on AC with background virtualization and desktop activity.
[Verified rates](results/arm64-packed-words.jsonl),
[samples and host snapshots](results/arm64-packed-words.tar.gz),
[build and input hashes](results/arm64-packed-words-manifest.txt).

```sh
export JSON_STRUCTURAL_SWEEP=words-packed
node corpora/json-as/structural/build.mjs "$arch" words-packed
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$out/$arch/v8/plain.wasm" "$out/$arch/v8/words.wasm" "$out/$arch/v8/words-packed.wasm"
sh corpora/json-as/digit-runs/build-wago.sh "$out/packed-word-runner"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON class packing' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/packed-word-rates" "$out/packed-word-runner/wago"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/packed-word-rates"
```

Use the `words-wago` sweep to compile both scalar profiles with the
Wago hint. It writes the modules under `wago-qualified/$arch/wago`
and measures only Wago. With Wago-specific code generation, packed
gathering improved all five fixtures in both execution orders. Combined
gains were 2.8–7.4%. Twitter reached 2,383 MiB/s, up from 2,263 MiB/s.
ARM64 Wago now selects packed gathering in optimized SIMD-free builds.
The rebuilt default matched the timed module byte for byte, and replay
verified all 15 throughput rows. The host was on AC with background
virtualization and Docker activity.
[Wago rates](results/arm64-packed-words-wago.jsonl),
[raw samples, transform revision, and host snapshots](results/arm64-packed-words-wago.tar.gz).

## Sparse bracket windows

The `empty` experiment computes the final quote parity with one word
population count when a window has no brackets or escaped quotes.
`sparse` also handles a single bracket by counting the quotes before
its bit. It reads the bracket's code unit only when the bracket is
outside a string. `leading` narrows the cross-window backslash check
to cases where a carried run could reach the first quote. The build
compares these handwritten schedules with the existing `bits` schedule
and plain SIMD.

```sh
arch=arm64
out=build/json-structural
node corpora/json-as/structural/build.mjs "$arch" sparse-events
node corpora/json-as/structural/fixtures.mjs
dir="$out/$arch/v8"
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$dir/plain.wasm" "$dir/bits.wasm" "$dir/empty.wasm" "$dir/sparse.wasm" "$dir/leading.wasm"
export JSON_STRUCTURAL_SWEEP=sparse-events
python3 ~/benchmark-lock.py --wait --owner 'as-simd: sparse JSON events' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/sparse-events-results/$arch" "$WAGO_STREAM_RUNNER"
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/sparse-events-results/$arch"
```

On M4 Wago the single-bracket schedule improved Twitter from
**12,192 to 13,573 MiB/s** compared with the four-vector `bits` schedule.
Plain SIMD reached **13,004 MiB/s** in the same capture. It stayed within
2.5% of `bits` on Canada, CITM, and the escape-heavy array. V8 and
JavaScriptCore changed by less than 5% on the same schedule.
[M4 sparse-event samples](results/arm64-sparse-events).

Use `AS_SIMD_JSON_STRUCTURAL=sparse` to select the single-bracket schedule
automatically. Build with `auto-sparse` in place of `sparse-events` to
check byte-for-byte equivalence with the handwritten module. The
`sparse-qualification` sweep compares it with plain SIMD and the
transform with structural scheduling disabled.

The ARM64 Wago speed profile selects `sparse`. In the automatic-build
capture, Wago measured **10,707 → 14,096 MiB/s** from plain SIMD on
Canada, **8,084 → 9,980** on CITM, and **12,129 → 12,651** on Twitter.
The escape-heavy array reached **1.51×** plain SIMD.
[M4 automatic-build samples](results/arm64-sparse-qualification).

The same automatic build on Ryzen Wago measured **13,341 → 18,098 MiB/s**
from plain SIMD on Canada, **9,208 → 8,842** on CITM, and
**14,823 → 13,602** on Twitter. The sparse schedule is opt-in on x64.
[Ryzen automatic-build samples](results/x64-sparse-qualification),
[Ryzen handwritten schedule samples](results/x64-sparse-events).

## Deferred bracket classification

The `late` schedule resolves quote parity and escapes before classifying
brackets. The ordinary path can then skip brackets in a window with no
outside lanes and only extracts the bracket and closing masks it uses.
The fallback for malformed escape sequences still visits quotes and
brackets in input order. A second schedule, `lut`, tags quotes, slashes,
and brackets using two SIMD nibble tables.

The `late` experiment qualified the 64-unit loops used by the ARM64 V8
and JavaScriptCore profiles at `-O3`. Each JavaScript cell gives
the previous transform and `late` in MiB/s of UTF-16 input from the two
opposite module orders.

| Fixture | V8 | JavaScriptCore |
| --- | ---: | ---: |
| Canada | 14,990 → **17,500** | 14,290 → **14,773** |
| CITM catalog | 12,817 → **14,764** | 12,903 → **13,154** |
| Twitter | 15,922 → **19,032** | 15,055 → **16,934** |
| Escaped strings | 11,621 → **12,970** | 10,978 → **11,921** |
| Dense brackets | 9,601 → **10,048** | 6,957 → **7,046** |
| Long strings | 18,322 → **20,610** | 17,903 → **18,307** |

In separate pairs, plain SIMD on V8 reached 10,514 MiB/s on Canada,
6,578 on CITM, and 15,094 on Twitter. The handwritten separate-mask
schedule reached 16,540, 14,146, and 15,370 respectively. Wago retains
the sparse schedule after `late` reduced Twitter throughput from
13,508 to 12,685 MiB/s. The table lookup stays opt-in.
The M4 ran on battery with background VM and wasm.fyi activity.
[Raw samples](results/arm64-late-events).

```sh
npm run build:transform
arch=arm64
out=build/json-structural
dir="$out/$arch/v8"
export JSON_STRUCTURAL_SWEEP=late-events
node corpora/json-as/structural/build.mjs "$arch" late-events
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$dir/plain.wasm" "$dir/default.wasm" "$dir/classify.wasm" "$dir/auto-late.wasm" "$dir/auto-lut.wasm"
node corpora/json-as/structural/fixtures.mjs
python3 ~/benchmark-lock.py --wait --owner 'as-simd: deferred JSON classification' -- \
  sh corpora/json-as/structural/measure.sh "$arch" "$out/input" "$out/late-events" "$WAGO_STREAM_RUNNER" \
  canada citm_catalog twitter escapes brackets long_strings
node corpora/json-as/structural/report.mjs "$arch" "$out/input" "$out/late-events"
```

Rebuild the pinned Wago runner for this suite. Set
`AS_SIMD_JSON_STRUCTURAL=bits` to restore the previous ARM64 JavaScript
profile. The `default.wasm` fixture in this build retains that paired
control. The `shipping.wasm` fixture uses the pre-short-tail defaults.

## 32-unit tails

The `half` experiment uses two packed SIMD vectors per 32 UTF-16 code
units and computes the quote prefix with five integer XOR shifts. It
nearly doubled V8 throughput on the 49-unit Twitter object, while Canada
fell from 17,116 to 10,919 MiB/s. The `half-tail` schedule keeps the
64-unit loop and applies the smaller window only to the remaining input.
It checks the linear-memory bound before using the shorter loop, preserving
the original trap order for an overlong supplied span.

Each cell is the previous tuned profile → `half-tail`, in MiB/s of UTF-16
input. The short objects are re-serialized child values from the pinned
documents. These are structural scan measurements with the actual end
supplied to the scanner. Typed deserialization and calling the scanner
with the enclosing document's end can give different results.

| Input | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada | 17,581 → 17,439 | 14,941 → 14,824 | 13,645 → 14,112 |
| CITM Catalog | 15,540 → 15,488 | 13,471 → 13,415 | 11,485 → 11,464 |
| Twitter | 18,766 → 18,845 | 16,677 → 16,427 | 13,358 → 13,581 |
| Escapes | 13,287 → 13,339 | 11,691 → 11,665 | 7,820 → 8,005 |
| Dense brackets | 10,009 → 10,024 | 7,236 → 7,134 | 5,454 → 6,670 |
| Canada child | 5,510 → 5,633 | 5,231 → 5,577 | 239 → 239 |
| CITM Catalog child | 5,560 → 6,465 | 6,295 → 6,870 | 260 → 258 |
| Twitter child | 2,732 → 5,254 | 4,234 → 5,762 | 301 → 303 |

For the Twitter child, the separate plain-SIMD pairs measured 2,828 MiB/s
on V8, 4,296 on JavaScriptCore, and 300 on Wago. The Wago short-object
measurements include one host call per object. The M4 Max ran on AC
with an active background VM and indexing. The captures pair opposite
module orders. Differences near parity remain uncertain.
[32-unit window capture](results/arm64-half.tar.gz),
[32-unit tail capture](results/arm64-half-tail.tar.gz).

ARM64 V8 selects `half-tail` at `-O3`. The default module matches the
timed build byte for byte. To force the short tail on other profiles,
set `AS_SIMD_JSON_STRUCTURAL=half-tail`.

```sh
npm run build:transform
out=build/json-structural
export JSON_STRUCTURAL_SWEEP=half-tail
node corpora/json-as/structural/build.mjs arm64 "$JSON_STRUCTURAL_SWEEP"
node corpora/json-as/structural/fixtures.mjs
dir="$out/arm64/v8"
node corpora/json-as/structural/check.mjs "$out/oracle.wasm" \
  "$dir/plain.wasm" "$dir/shipping.wasm" "$dir/default.wasm"
sh corpora/json-as/digit-runs/build-wago.sh "$out/half-runner"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON short tails' -- \
  sh corpora/json-as/structural/measure.sh arm64 "$out/input" "$out/replay" "$out/half-runner/wago"
node corpora/json-as/structural/report.mjs arm64 "$out/input" "$out/replay"
```

To replay the archived results, extract the corresponding archive into
`"$out/replay"` in place of the timing step. Set
`JSON_STRUCTURAL_SWEEP=half` and pass `auto-half.wasm` to the checker in
place of `default.wasm` to reproduce the fixed-window experiment.

## Child scans with the enclosing document's bound

This sweep takes up to 2,048 child offsets from each pinned document
and passes the enclosing document's end on every call. It also runs
a separate subset whose child spans are at most 64 UTF-16 code units.
Both subsets use the original document bytes. The fixture generator
skips quoted tokens and records the matching end for every composite.
The runners check each returned end against the fixture before timing.
An exported Wasm loop amortizes the host crossing over the request table.
Throughput counts the sum of the individual child spans in UTF-16 bytes.

The `half-prefix` experiment uses two short SIMD windows before the
64-unit loop. The `half-prefix-first` variant also checks the first
outside bracket in a GP register when the root is one level deep.
If that bracket closes the root, it returns before building the SIMD
closing mask. `half-prefix-select` returns immediately for an empty
composite and uses the short probe only when the first code unit after
the opener is a quote. All three check the memory span before probing
so a supplied end outside linear memory retains the original traps.

The selective probe was fastest on short Twitter and CITM Catalog
children. These are the shipping transform → selective probe rates in
MiB/s, paired in opposite module orders on an M4 Max.

| Child workload | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Canada, all lengths | 16,050 → 16,851 | 14,210 → 14,132 | 13,215 → 13,150 |
| CITM Catalog, all lengths | 7,329 → 7,861 | 6,898 → 7,528 | 4,693 → 5,442 |
| Twitter, all lengths | 15,578 → 17,244 | 14,325 → 14,481 | 11,291 → 11,695 |
| Canada, up to 64 units | 7,336 → 6,923 | 7,100 → 6,823 | 4,809 → 4,602 |
| CITM Catalog, up to 64 units | 3,012 → 3,870 | 3,113 → 4,464 | 2,120 → 2,812 |
| Twitter, up to 64 units | 2,413 → 3,432 | 2,508 → 4,002 | 1,658 → 2,538 |

On short Twitter children, the separate plain-SIMD pairs measured
2,290 MiB/s on V8, 2,903 on JavaScriptCore, and 1,799 on Wago. The
selective probe reached 1.50×, 1.38×, and 1.41× those rates. Compared with
the unconditional entry probe, the selective variant reduced the loss
on short Canada children from 20% to 6% on V8. Background indexing and
a VM were active, so differences near parity remain uncertain.
[Unconditional probe samples](results/arm64-prefix.tar.gz),
[Selective probe samples](results/arm64-prefix-select.tar.gz).

The V8 typed-parser comparison used the same pinned source, strict SIMD,
disabled caching, and Binaryen 130 postprocessing as the classic corpus.
The parser matched the upstream model oracle and both variants produced
identical serialized bytes. Across the three minified inputs, complete
typed parsing stayed near parity in the paired samples. The rates of
the shipping profile → selective probe, in MiB/s of original UTF-8,
were 1,083 → 1,103 for Canada, 1,567 → 1,527 for CITM Catalog, and
1,056 → 1,096 for Twitter. The selective probe stays opt-in because
the scanner gains vary by child shape and the complete-model gains
are uncertain. Set `AS_SIMD_JSON_STRUCTURAL=half-prefix-select` to use it.
[Typed V8 samples](results/arm64-prefix-select-typed.tar.gz).

```sh
npm run build:transform
out=build/json-structural
sh corpora/json-as/digit-runs/build-wago.sh "$out/prefix-runner"
for sweep in prefix prefix-select; do
  export JSON_STRUCTURAL_SWEEP="$sweep"
  node corpora/json-as/structural/build.mjs arm64 "$sweep"
  node corpora/json-as/structural/fixtures.mjs
  python3 ~/benchmark-lock.py --wait --owner 'as-simd: JSON child scans' -- \
    sh corpora/json-as/structural/measure.sh arm64 "$out/input" "$out/$sweep-results" "$out/prefix-runner/wago"
  node corpora/json-as/structural/report.mjs arm64 "$out/input" "$out/$sweep-results"
done
```

For the typed comparison, stage the pinned classic source using the
[classic corpus instructions](../classic). The commands below reuse its
staged source and run both orders for each minified payload.

```sh
out=build/json-structural
upstream="$PWD/build/json-classic/upstream"
for mode in half-tail half-prefix-select; do
  dir="$out/typed-$mode"
  AS_SIMD_CLASSIC=1 AS_SIMD_JSON_DIGITS=0 AS_SIMD_JSON_STRUCTURAL="$mode" \
    JSON_AS_DIR="$upstream" AS_SIMD_MODEL_OUT="$dir" AS_SIMD_MODEL_VARIANTS=classic-v8 \
    node corpora/json-as/build-models.mjs canada citm_catalog twitter
  mkdir -p "$dir/optimized"
  for wasm in "$dir"/*.wasm; do
    wasm-opt "$wasm" -o "$dir/optimized/${wasm##*/}" -O4 -tnh -iit -ifwl -s 0 \
      --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
      --enable-tail-call --enable-sign-ext --enable-mutable-globals
  done
done
python3 ~/benchmark-lock.py --wait --owner 'as-simd: typed child probe comparison' -- sh -ec '
  out=$1
  inputs=$2/assembly/__benches__/payloads
  for model in canada citm_catalog twitter; do
    a="$out/typed-half-tail/optimized/$model-classic-v8.wasm"
    b="$out/typed-half-prefix-select/optimized/$model-classic-v8.wasm"
    schema="$out/typed-half-tail/$model.schema.json"
    node corpora/json-as/models.mjs "$a" "$b" "$inputs/$model.min.json" --schema="$schema" --validate
    node corpora/json-as/models.mjs "$b" "$a" "$inputs/$model.min.json" --schema="$schema" --validate
  done
' sh "$out" "$upstream"
```
