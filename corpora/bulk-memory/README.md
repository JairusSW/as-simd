# Backward SIMD copies and fills

The transform folds descending 16-byte copy loops into
`memory.copy` and byte fills into `memory.fill`. It recognizes
pre-decremented indices, post-decremented indices, and pointers
that step backward before each access.

The bulk path requires at least 1 KiB, complete in-bounds spans,
and a direction that agrees with memmove. The original loop
handles overlap that would propagate overwritten bytes, possible
traps, and wrapped addresses. The final condition check preserves
post-decremented counters and other live values. Shared memory
and builds without bulk-memory retain the existing loops.

## Apple M4 Max

These are MiB/s at 1 MiB. Each cell gives plain SIMD /
automatic bulk lowering / handwritten bulk operations.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Backward copy | 52,258 / **80,117** / 78,474 | 53,979 / **79,134** / 77,487 | 36,999 / **55,242** / 55,504 |
| Pre-decrement copy | 53,016 / **80,013** / 77,610 | 50,324 / **77,813** / 76,962 | 39,687 / **56,280** / 55,983 |
| Backward cursor copy | 57,775 / **80,419** / 78,307 | 53,620 / **80,249** / 79,233 | 42,811 / **56,652** / 55,710 |
| Backward byte fill | 52,991 / **120,751** / 122,032 | 59,202 / **118,619** / 120,085 | 49,293 / **73,613** / 73,698 |

At 64 KiB, the automatic builds reached **1.86–2.37×** plain
SIMD. At 1 MiB they reached **1.32–2.28×** and stayed within
about 3% of handwritten bulk operations. The M4 Max ran on
AC power with a background VM and Docker activity.
[Raw samples for both sizes](results/reverse-arm64)

Both target builds checked partial overlap in both directions,
exact aliases, unaligned buffers, wrapped lengths, return values,
and every write before a boundary trap. ARM64 V8, JavaScriptCore,
and Wago select the rewrite at `-O3`. The build checks that
these defaults emit the measured Wasm byte for byte.

## Reproduce

Use the [pinned Twitter fixture](../README.md#build-the-24-standalone-programs)
and a [stream runner](../stream-order#reproduce) built from this
checkout against Wago revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
sh corpora/bulk-memory/build-reverse.sh arm64
export AS_SIMD_HALFWORD_SUITE=reverse-bulk
out=build/reverse-bulk/results
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: backward bulk memory' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_REVERSE_BULK=0` to disable the rewrite or `1`
to test it on another target.

## The same loops without Wasm SIMD

The ARM64 fallback recognizes the loops before vector operations
are translated into packed words. It emits a single bulk operation
for the same in-bounds spans, then publishes the saved high word
that the final load or splat would have left for the fallback API.
The resulting Wasm validates with SIMD disabled.

At 1 MiB, each cell gives previous fallback / automatic bulk
lowering in MiB/s. The other two copy forms are in the capture.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| Backward copy | 29,847 / **78,782** | 9,404 / **80,261** | 24,446 / **61,886** |
| Backward byte fill | 598 / **118,024** | 702 / **119,893** | 477 / **72,092** |

Across the three copy forms, the 1 MiB speedups were **2.38–8.53×**
over the previous fallback. Byte fill gained **151–197×** by
skipping the boxed vector created on each old fallback iteration.
All four kernels were within 3% of the previous fallback at
256 bytes. At 1 MiB the automatic code reached **1.38–2.21×**
the plain SIMD loops. The M4 Max ran on AC power with an
active background VM. [Raw samples](results/reverse-word-arm64)

At `-O3`, the ARM64 V8, JavaScriptCore, and Wago profiles produce
the measured SIMD-free Wasm byte for byte. Build with
`sh corpora/bulk-memory/build-reverse.sh arm64 reverse-word-bulk`.
Use `AS_SIMD_HALFWORD_SUITE=reverse-word-bulk`, pass buffer sizes
`256 65536 1048576`, and save results under
`build/reverse-word-bulk/results` in the commands above. Use
`AS_SIMD_REVERSE_WORD_BULK=0` to disable the SIMD-free rewrite
or `1` to try it on another target.

## Forward copies that repeat a prefix

A forward copy loop can propagate its own writes when the destination
starts inside the input. If the gap is at least 16 bytes, every vector
load reads a fully initialized prefix. The experimental
`AS_SIMD_REPEAT_COPY=1` lowering grows that prefix with `memory.copy`,
doubling the amount available on each iteration. The original loop
handles shorter gaps, partial traps, and short buffers. The same
schedule works with Wasm SIMD disabled. When an existing equal-input
rule reduces a map to a copy, such as XOR parity with two identical
addresses, the lowering can expand the remaining input in both builds.

The corpus compares the cursor, indexed, and byte-range loop forms in
stock SIMD, the prior optimizer, the new schedule, and a handwritten
schedule that reuses a prefix of roughly 16 KiB. It also compares both
SIMD-free schedules. The oracle tests gaps around the vector-width and
bulk-size cutoffs and compares memory after trapping calls.

On Ryzen 9 5950X, the cursor copy at 1 MiB with the destination 17 bytes
ahead reached the following rates. Each pair comes from its own run.

| Engine | Stock SIMD → automatic MiB/s | Prior SWAR → automatic SWAR MiB/s | Automatic vs. handwritten |
| --- | ---: | ---: | ---: |
| V8 | 2,470 → 28,870 (11.73×) | 2,547 → 28,414 (11.34×) | 0.83× |
| JavaScriptCore | 2,521 → 29,121 (11.64×) | 2,587 → 28,689 (11.18×) | 0.85× |
| Wago | 2,386 → 26,630 (11.07×) | 2,412 → 26,051 (10.78×) | 0.86× |

The three loop forms reached roughly 19–22× stock SIMD at 64 KiB with
the same gap. At 1 MiB and a 4 KiB gap, the native schedule ranged
from 0.98× to 1.41× stock SIMD across the engines. The disjoint
and 15-byte-gap native paths stayed within about 3% of the preceding
optimizer at both sizes. The handwritten cache tile led the automatic
schedule at 1 MiB on both tested gaps that use repeat copies.

The uncapped capture used AssemblyScript 0.28.20 at transform revision
`c5690861bf57077925ca3dbec20d3843cafe1729`, Node 26.4.0, Bun 1.4.0,
and Wago built with Go 1.27.4. It used logical CPU 2, 64-byte-aligned
source buffers, and 4 MiB per timing round. All six Wago profiles and
both orders of the JavaScript pairs checked output bytes before timing.
[Rates, sample archive, and module hashes](results/repeat-copy-x64/).

`AS_SIMD_REPEAT_COPY=tile` caps copies at the first doubled prefix
that reaches 16 KiB. The repeated tile remains a multiple of the
original gap, so unaligned periods retain their phase. For the
tiled benchmark, set `AS_SIMD_REPEAT_COPY_SWEEP=tile` and use
`out=build/repeat-copy-tile/$arch`. The `control` and
`word-control` builds use uncapped doubling, and the automatic
builds use the capped schedule.

### Cache-sized copies on Ryzen

At 1 MiB, these ratios are geometric means across the three loop forms.
Each entry compares the native capped schedule with uncapped doubling
and with the handwritten cache tile.

| Runtime | 17-byte gap vs. doubling | vs. handwritten | 4 KiB gap vs. doubling | vs. handwritten |
| --- | ---: | ---: | ---: | ---: |
| V8 | 1.15× | 0.99× | 1.20× | 1.01× |
| JavaScriptCore | 1.14× | 1.00× | 1.22× | 0.99× |
| Wago | 1.18× | 1.00× | 1.16× | 0.97× |

The SIMD-free schedule gained 13–21% over uncapped doubling at 1 MiB
and stayed within 1% of handwritten throughput. At 64 KiB, the SIMD-free
JavaScriptCore profile lost 8% at the 17-byte gap. Large spans are the
clearer candidate for capped copies. Disjoint buffers and the 15-byte
gap stayed within 2% of uncapped doubling on both paths.

This capture uses transform revision
`c5869408af638a15ce41d0a23a5e4ba684362ff7` and the same CPU, input, and
runtime versions as above.
[Paired rates, archive, and module hashes](results/repeat-copy-tile-x64/).

The experimental `AS_SIMD_REPEAT_COPY=adaptive` schedule uses
uncapped doubling below 256 KiB and caps the prefix for larger
copies. The threshold lies between the measured 64 KiB and 1 MiB
sizes. Set `AS_SIMD_REPEAT_COPY_SWEEP=adaptive` and
`out=build/repeat-copy-adaptive/$arch` to compare that size-based
choice with the always-capped schedule.

In the [Ryzen adaptive capture](results/repeat-copy-adaptive-x64/),
the adaptive schedule at 1 MiB and a 17-byte gap reached 12.53–13.78×
plain SIMD and 0.98–1.00× the always-capped schedule across V8,
JavaScriptCore, and Wago. The capture spans four buffer layouts and
two payload sizes. The adaptive rule showed no consistent advantage
over always capping.

```sh
arch=x64
out=build/repeat-copy/$arch
atock -t build -- env GOPATH="$(go env GOPATH)" GOMODCACHE="$(go env GOMODCACHE)" GOCACHE="$(go env GOCACHE)" sh -ec '
  npm run build:transform
  sh corpora/bulk-memory/repeat-copy.sh "$1" build
  cp ../json-as/assembly/__benches__/payloads/twitter.min.json "$2/input.bin"
  GOTOOLCHAIN=go1.27.4 sh corpora/json-as/digit-runs/build-wago.sh "$2/runner"
' sh "$arch" "$out"
atock -t bench -d 'as-simd: forward repeat copy' -e 3m -- sh corpora/bulk-memory/repeat-copy.sh "$arch" measure
node corpora/bulk-memory/report-repeat-copy.mjs "$out"
```

### Grouped native copies

The `vector4` and `vector8` sweeps compare the existing bulk-memory
lowering with a native loop that stages four or eight vector loads
before their corresponding stores. This schedule is used on
forward-safe spans of 256 KiB and larger. The handwritten comparison
stages eight vectors. The control and candidates use the same
cache-tiled schedule when the destination overlaps a later read.

On the Ryzen 5950X at 1 MiB with disjoint buffers, the four-vector
schedule recovered the throughput lost to the bulk copy. Rates are
geometric means across cursor, indexed, and remaining-byte loops.
The ratios combine paired samples in both process orders.

| Runtime | Four vectors, MiB/s vs. bulk control | Speedup vs. bulk control | Speedup vs. plain SIMD | Speedup vs. handwritten eight vectors |
| --- | ---: | ---: | ---: | ---: |
| V8 | 33,443 | 1.77× | 1.03× | 1.01× |
| JavaScriptCore | 33,577 | 1.81× | 1.04× | 0.99× |
| Wago | 32,635 | 1.74× | 1.44× | 1.08× |

At the same size and a 17-byte forward overlap, the four-vector
build stayed within 1% of the bulk control. The capture used transform
revision `0cfb9ffc45c7c41028d058921be58c9b63384da5`, Node 26.4.0,
Bun 1.4.0, and the pinned Wago runner on CPU 2.
[Paired rates, samples, and module hashes](results/grouped-native-copy-x64/).

The four-vector path is selected for x64 V8 and JavaScriptCore speed
builds. With the normal compiler settings and disjoint 1 MiB buffers,
the cursor and indexed forms reached 1.79–1.81× the prior V8 schedule
and 1.75–1.78× the prior JavaScriptCore schedule. All four comparisons
matched the handwritten implementation. Wago remains opt-in after a
9% regression on the 64 KiB indexed copy in the same run. Set
`AS_SIMD_NATIVE_COPY=0` to disable grouping or `4` or `8` to select a
width explicitly.
[Default-selection capture and module hashes](results/grouped-native-copy-x64/vector-trial/).

Use the pinned payload and Wago runner from the repeat-copy build for
both sweeps. Stage them under `build/repeat-copy-vector4/$arch` and
`build/repeat-copy-vector8/$arch` as `input.bin` and `runner/wago`.
Use the x64 `vector-trial` sweep with layout `disjoint` to reproduce the
comparison on ordinary compiler settings, forcing four vectors even
under Wago. The x64 `vector-default` sweep uses the shipped selection.

```sh
for sweep in vector4 vector8; do
  AS_SIMD_REPEAT_COPY_SWEEP="$sweep" sh corpora/bulk-memory/repeat-copy.sh "$arch" build
done
atock -t bench -d 'as-simd: grouped native copy' -e 5m -- sh -ec '
  for sweep in vector4 vector8; do
    AS_SIMD_REPEAT_COPY_SWEEP="$sweep" AS_SIMD_REPEAT_LAYOUTS="disjoint 17" \
      sh corpora/bulk-memory/repeat-copy.sh "$1" measure
  done
' sh "$arch"
for sweep in vector4 vector8; do
  node corpora/bulk-memory/report-repeat-copy.mjs "build/repeat-copy-$sweep/$arch" disjoint 17
done
```

## Repeated vectors

For a loop that writes the same 16-byte pattern, as-simd can store
four copies first, then double the initialized region with
`memory.copy` until the span is full. This covers constant audio
samples, a broadcast pixel, and records captured before the loop.
The fast path requires an in-bounds private-memory span of at least
4 KiB. The original stores handle shorter spans and preserve writes
before a trap.

Backward record fill at 64 KiB on M4 Max, in MiB/s of output:

| Runtime | Previous as-simd | Automatic bulk fill | Handwritten bulk fill |
| --- | ---: | ---: | ---: |
| V8 | 41,517 | **98,330** | 101,252 |
| JavaScriptCore | 57,281 | **105,099** | 102,892 |
| Wago | 41,463 | **69,432** | 69,078 |

That is **1.67–2.37×** the previous transform. The gain at 1 MiB
was **18–55%**. Forward fills had mixed results against the
existing vector loop scheduler. ARM64 V8, JavaScriptCore, and
Wago now select bulk expansion for backward fills at `-O3`.
Their generated backward loop matches the measured loop.
The capture at `e6fde996` recorded AC power and background VM
and Docker activity. [Raw samples across all four kernels and three sizes](results/pattern-arm64)

```sh
npm run build:transform
sh corpora/bulk-memory/build-pattern.sh arm64
export AS_SIMD_HALFWORD_SUITE=pattern-fill
out=build/pattern-fill/results
python3 ~/benchmark-lock.py --wait --planned-minutes 5 --owner 'as-simd: repeated vector fills' -- \
  sh corpora/dot/measure-halfword.sh arm64 build/twitter.min.json "$out" "$WAGO_STREAM_RUNNER" 4096 65536 1048576
node corpora/stream-cursors/report-tiles.mjs build/twitter.min.json "$out"
```

Set `AS_SIMD_PATTERN_FILL=1` to test both directions, `reverse`
for backward fills only, or `0` to disable the rewrite.

### Repeated patterns without Wasm SIMD

The SIMD-free transform seeds one vector from the captured value,
then expands the pattern using bulk memory. It handles forward
cursor loops, forward indexed loops, and backward indexed loops.
The fast path preserves the final cursor or counter and the
fallback's saved words. The original code handles short spans,
wrapped addresses, and accesses that can trap.

At 1 MiB on M4 Max, the table gives the previous SWAR fallback
and automatic bulk fill rates in MiB/s.

| Operation | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| RGBA fill | 22,230 / **81,659** | 20,637 / **83,307** | 14,812 / **62,720** |
| Audio pattern | 21,507 / **79,143** | 13,404 / **83,940** | 14,940 / **63,075** |
| Forward record fill | 10,332 / **81,587** | 16,284 / **83,497** | 4,589 / **62,714** |
| Backward record fill | 10,039 / **82,057** | 16,252 / **81,382** | 4,477 / **61,789** |

The 1 MiB results were **3.67–13.80×** the previous SWAR
fallback and **1.21–2.15×** plain SIMD. All were within about
5% of handwritten SIMD-free bulk fills. The 64 KiB results
were **3.24–16.83×** the previous fallback and **1.51–2.56×**
plain SIMD. The M4 Max ran on AC power with a background VM.
[Raw samples at 4 KiB, 64 KiB, and 1 MiB](results/word-pattern-arm64)

Both target builds passed checks for aliased source records,
out-of-bounds calls, and the saved words used by the SWAR
fallback. ARM64 V8, JavaScriptCore, and Wago select the pass
automatically at `-O3` with SIMD disabled. The default builds
match the measured Wasm byte for byte.

To reproduce the SIMD-free run, build with
`sh corpora/bulk-memory/build-pattern.sh arm64 word-pattern-fill`.
In the timing commands above, use
`AS_SIMD_HALFWORD_SUITE=word-pattern-fill` and write receipts
under `build/word-pattern-fill/results`. Set
`AS_SIMD_PATTERN_WORD_FILL=0` to isolate the previous fallback
or `1` to try the rewrite on another target.

### Forward copies and byte fills without Wasm SIMD

Set `AS_SIMD_FORWARD_WORD_BULK=1` to lower forward cursor, indexed,
and remaining-byte loops to bulk memory in SIMD-free builds. Guards
preserve the original loop for short spans and potentially trapping
accesses, and for overlaps where earlier stores affect later reads.
The original tail handles any remaining bytes.

The [zlib stored-block encoder](../zlib#forward-copy-without-wasm-simd)
uses the remaining-byte form. Run the focused correctness suite with
`npm run build:transform && node transform/__tests__/bulk-memory.test.mjs`.

## Equal inputs in binary SIMD maps

If the two input pointers are equal, integer residual and bitmap
difference maps can fill the output with zero. A blend using rounded
average can copy the input. The same rule handles integer minimum,
maximum, and other operations with a known result on equal operands.
It starts at 1 KiB and checks both memory spans. The copy shortcut keeps
the original forward loop when an overlapping destination would change
later reads. The fill remains valid with that overlap because its
result is constant. Final cursor and count values match the original
loop. The test suite also checks partial writes before a trap.

ARM64 V8 and JavaScriptCore enable the general shortcut at `-O3` when
bulk memory is available. The original Wago profile left it opt-in.
At 64 KiB that profile's disjoint PCM
comparison varied by order, with ratios of 0.90× and 1.00× against the
prior transform. Disjoint JavaScript comparisons stayed within 2% at
64 KiB and 1 MiB.

At 1 MiB on M4 Max, the following rates measure output MiB/s with
two equal inputs and a separate destination. The JavaScript numbers
pair the automatic path directly with the handwritten SIMD loop. Wago
rotates the modules within each process. The capture recorded background
virtualization and desktop activity.

| Runtime | PCM residual, hand → auto | Bitmap difference, hand → auto | Luma blend, hand → auto |
| --- | ---: | ---: | ---: |
| V8 | 43,524 → 226,659 | 43,944 → 225,677 | 44,524 → 74,001 |
| JavaScriptCore | 60,944 → 232,698 | 53,044 → 227,087 | 53,157 → 74,962 |
| Wago | 28,845 → 70,019 | 28,651 → 69,797 | 28,641 → 52,285 |

[Raw samples and both layouts](equal-input-results/arm64).

```sh
npm run build:transform
root=build/equal-input-maps
input=build/twitter.min.json
sh corpora/bulk-memory/equal-inputs.sh arm64 build
sh corpora/bulk-memory/equal-inputs.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: equal SIMD inputs' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure "$input" "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INPUT_ALIAS=equal node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/equal"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results/arm64/separate"
```

### Indexed equal-input maps

The same shortcut recognizes signed and unsigned counted loops that
address each vector as an invariant base plus the index scaled by 16.
A shared offset local can be computed in the store address and reused
by the loads. The bulk branch restores both the index and that offset
on exit. The three-input bitwise shortcut also recognizes this loop
form. The tests compare live indices, wrapping address arithmetic,
overlap in both directions, and writes before a trap.

On M4 Max with aligned 1 MiB buffers and equal inputs, each cell gives
output MiB/s and the rate relative to plain SIMD. Wago rotated all
four profiles. The JavaScript engines paired directly with plain SIMD.

| Indexed kernel | V8 | JavaScriptCore | Wago |
| --- | ---: | ---: | ---: |
| PCM residual | 242,577 (5.07×) | 242,004 (5.11×) | 73,843 (2.71×) |
| Bitmap difference | 242,769 (5.07×) | 244,625 (5.13×) | 73,815 (2.69×) |
| Luma blend | 80,664 (1.68×) | 81,013 (1.70×) | 56,278 (2.04×) |

With separate inputs, the three-kernel geometric means against the
matched transform control were 1.00–1.02× on the two JavaScript engines
across both tested sizes. Wago's separate-input PCM residual measured
0.77× at 64 KiB and 0.76× at 1 MiB, so that Wago profile kept the
binary shortcut opt-in. ARM64 V8 and JavaScriptCore default builds matched
the enabled binaries byte for byte. The M4 ran on AC power with
background media analysis and indexing activity.
[Raw samples](equal-indexed-results/arm64.tar.gz),
[module hashes](equal-indexed-results/manifest.json),
[equal inputs](equal-indexed-results/equal-summary.jsonl),
[separate inputs](equal-indexed-results/separate-summary.jsonl).

Use the same build, verification, measurement, and replay commands as
the pointer-loop suite with `AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-maps`
exported and `root=build/equal-indexed-maps`. The captured build is
`3d7cc164`.

### Scheduling indexed maps with separate inputs

ARM64 JavaScriptCore and Wago now also convert indexed wrapping i16
subtraction and rounded u8 average into advancing cursors. This gives
the existing pointer-loop optimizer access to the same operation
grouping and load scheduling it uses for ordinary pointer loops.
The bulk-memory alias policy still follows each runtime's profile.

These are M4 Max output MiB/s with separate inputs, with ratios
against plain AssemblyScript SIMD. JavaScriptCore's default matches
the earlier cursor experiment byte for byte. Wago's rows are a separate
measurement of the exact default with the binary alias shortcut off.

| Runtime | Input | PCM residual | Luma blend |
| --- | ---: | ---: | ---: |
| JavaScriptCore | 64 KiB | 68,450 (1.51×) | 68,282 (1.50×) |
| JavaScriptCore | 1 MiB | 37,519 (1.00×) | 36,582 (0.99×) |
| Wago | 64 KiB | 36,044 (1.49×) | 35,094 (1.46×) |
| Wago | 1 MiB | 37,263 (1.37×) | 37,411 (1.45×) |

Wago exceeded the handwritten reference by 26–38% across both sizes.
JavaScriptCore was within 0.4% of handwritten on these separate-input
pairs. V8 keeps its previous defaults. Forcing cursors on V8 reached
1.13× plain SIMD on both maps at 64 KiB, and 1.00× PCM residual and
0.96× luma blend at 1 MiB. The M4 ran on AC with desktop activity and
background indexing. [Three-engine experiment](indexed-cursor-results/experiment-arm64.tar.gz),
[Wago default receipts](indexed-cursor-results/selected-arm64.tar.gz),
[experiment hashes](indexed-cursor-results/experiment-sha256.txt),
[Wago default hashes](indexed-cursor-results/selected-sha256.txt).

Use the equal-input commands above with `AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-cursors`
and `root=build/equal-indexed-cursors` at revision `ec4beb32` to replay
the experiment. For the Wago-only default capture, use
`AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-selected` and
`root=build/equal-indexed-selected` at revision `0719d2f7`.

### Wago native alias branch layout

The Wago experiment moves the binary alias path's bounds checks and
bulk operation into shared helpers. The ordinary separate-input loop
falls through from the pointer comparison. `AS_SIMD_NATIVE_ALIAS_SCHEDULE=layout`
allows Binaryen to inline the helper, and `outline` retains the calls.
Both modes use the same alias and overlap rules.

Use `AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-native-layout` with the
equal-input build and measurement commands. Set
`AS_SIMD_NATIVE_ALIAS_CANDIDATE=layout` before building to measure the
inlined branch, or set it to `outline` to retain the helper calls. The
candidate defaults to `terminal`. The build checks
all variants against plain SIMD for overlaps and memory traps.

The inlined layout reached **69,267 MiB/s for PCM residual**, **53,126
MiB/s for luma blend**, and **69,114 MiB/s for bitmap difference** with
equal inputs at 1 MiB on M4 Max Wago. Those were **2.68×**, **2.03×**,
and **2.70×** plain SIMD, respectively. With separate inputs, the three
maps measured 0.98–1.01× the current Wago default across 64 KiB and
1 MiB. The previous inline branch structure had measured 0.76× for
separate-input PCM residual at 1 MiB in an earlier capture.

Retaining the calls increased the equal-input rates over the Wago
default by 1.52–1.92× at 1 MiB. With separate inputs at that size, the
same profile reached 0.39–0.74× the default. The inlined layout keeps
the equal-input gains with near-parity separate-input throughput.
[Inlined samples](equal-native-layout-results/inlined-arm64.tar.gz) ·
[Outlined samples](equal-native-layout-results/outlined-arm64.tar.gz).

The full 24-program Wago cohort confirmed that the inlined layout
changes only PCM residual, luma blend, and bitmap difference. At
aligned 1 MiB, those three reached **37,395**, **37,757**, and
**36,172 MiB/s**, or **1.69×**, **1.60×**, and **1.54×** plain SIMD.
At 64 KiB with all buffers one byte off alignment, PCM residual ran
at 0.70× the Wago default and the other two ran at 0.94×. The native
layout remains opt-in. [Cohort timings and build manifest](equal-native-layout-results/cohort-arm64.tar.gz).

```sh
export AS_SIMD_COHORT_DIR=build/equal-native-cohort/arm64
atock -t test -- node corpora/cohort/build-unary-pipeline.mjs alias-layout
export AS_SIMD_COHORT_ALTERNATIVES=alias-layout-wago AS_SIMD_COHORT_ROUND_BYTES=8388608
atock -t bench -d 'as-simd: native Wago alias layout cohort' -- sh -eu -c '
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    dir=build/equal-native-cohort/results/phase-$phase
    sh corpora/cohort/measure.sh arm64 build/twitter.min.json "$dir" wago "$1"
    node corpora/cohort/report.mjs arm64 build/twitter.min.json "$dir" wago > "$dir/summary.jsonl"
  done
' sh "$WAGO_STREAM_RUNNER"
```

The `alias-dense` cohort build compares two additional layouts for
binary maps whose loop is the entire void function. `terminal` returns
after a successful bulk operation, so its separate-input loop can
remain at the top level. `isolate` also puts that loop in a private
function, so the alias guard has its own set of Wasm locals. Loops
with subsequent work keep their existing continuation. The build
checks that the separate-input callee has the same SIMD operation
sequence as the Wago control.

Use `alias-dense` in place of `alias-layout` in the cohort build
command above, and set
`AS_SIMD_COHORT_ALTERNATIVES=alias-terminal-wago,alias-isolate-wago`
for the measurement and report.

On M4 Max Wago, all three maps using the terminal-return variant
stayed within 2.3% of the previous separate-input profile at both
sizes and placements. At 64 KiB with buffers one byte off alignment,
PCM residual reached **26,314 MiB/s**, or **1.02×** the previous Wago
profile. The earlier inlined branch had reached **0.70×** in that
case. The isolated variant reached **26,727 MiB/s** in the new
comparison. [Full cohort samples and module hashes](equal-native-layout-results/terminal-cohort-arm64.tar.gz).

ARM64 Wago speed builds now select the terminal variant for wrapping
16-bit subtraction, rounded unsigned byte averages, and bitwise
`andnot` in terminal loops. The corpus verifies that the default and
the measured terminal profile emit the same Wasm for the 24 programs.
The indexed fixture makes the same comparison. Set
`AS_SIMD_BULK_EQUAL_INPUTS=0` for the earlier profile.

The enabled indexed build reached **72,358 MiB/s for PCM residual**,
**69,053 MiB/s for luma blend**, and **68,969 MiB/s for bitmap
difference** with equal inputs at 1 MiB on M4 Max. Those rates are
**2.73×**, **2.64×**, and **3.39×** plain SIMD. With separate aligned
inputs, the three maps stayed within 2.4% of the previous native
Wago profile at 64 KiB and 1 MiB.
[Default indexed capture](equal-native-layout-results/terminal-indexed-arm64.tar.gz).

## Equal inputs in three-stream bitwise maps

`AS_SIMD_BULK_EQUAL_BITWISE=1` at `-O3` checks the eight possible bit
combinations for a map made from two `and`, `andnot`, `or`, or `xor`
operations over three vector loads. When a pair of pointers is equal
and the result is a constant byte or one surviving input, the guarded
path uses a fill or copy. If the surviving input is the output buffer,
the path only advances the original cursors and counter.

The rule checks the complete span of every original load, including
loads whose values cancel. A copy keeps the original loop when a
forward overlap can propagate earlier stores. Tests cover all pointer
pairings, overlaps in both directions, traps after earlier stores,
wrapped lengths, and live cursor and count values.

ARM64 V8, JavaScriptCore, and Wago enable the rule in speed builds with
bulk memory. Set `AS_SIMD_BULK_EQUAL_BITWISE=0` to compare the previous
profile. At 1 MiB with equal inputs, the masked delta's XOR cancels and
the transform uses one zero fill. The rates below count MiB/s of output.

| Runtime | Masked delta, MiB/s | vs. previous as-simd | vs. plain SIMD | vs. handwritten SIMD |
| --- | ---: | ---: | ---: | ---: |
| V8 | 231,884 | 6.58× | 6.65× | 6.60× |
| JavaScriptCore | 221,420 | 6.27× | 6.32× | 6.34× |
| Wago | 68,818 | 2.03× | 3.69× | 3.04× |

The JavaScript columns use separate direct pairs. Across all three
kernels, both sizes, and all three engines, the disjoint-buffer comparison
stayed within 1.6% of its matched prior profile. At 1 MiB with disjoint
buffers, Wago RAID parity reached 1.43× plain SIMD. The alias rewrite
speeds up the equal-input case without reducing the traffic of the
disjoint loop. RAID parity with equal inputs already had a no-op path
in the previous transform. The M4 Max ran on AC with background VM and
desktop activity. [Per-kernel rates and raw samples](equal-bitwise-results/arm64).

```sh
npm run build:transform
export AS_SIMD_EQUAL_INPUT_SUITE=equal-bitwise-maps
root=build/equal-bitwise-maps
input=build/twitter.min.json
sh corpora/bulk-memory/equal-inputs.sh arm64 build
sh corpora/bulk-memory/equal-inputs.sh arm64 verify-default
sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
python3 ~/benchmark-lock.py --wait --planned-minutes 3 --owner 'as-simd: three-stream alias folding' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure "$input" "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INPUT_ALIAS=equal node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/equal"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs "$input" "$root/results/arm64/separate"
```

## Equal-input folding without SIMD

The ARM64 speed profiles enable equal-pointer folding in the SIMD-free
packed stream optimizer when bulk memory is enabled. Set
`AS_SIMD_WORD_EQUAL_INPUTS=0` to compare the previous profile. For each
pair of input streams, the optimizer evaluates the lane-local expression
under the assumption that the pointers coincide. Bitwise expressions use
truth tables. Arithmetic contributes identities such as equal-input
subtraction yielding zero and equal-input averaging preserving the input.
The generated guard checks every original input span. Copies preserve
forward overlap semantics, and a surviving input already at the
destination needs no copy.

The `equal-indexed-swar-bulk` fixture covers PCM residual, luma blend,
and bitmap difference. The `equal-bitwise-swar` fixture covers RAID
parity, masked delta, and bitmap clear in pointer-walking loops. Each
suite compares plain SIMD, handwritten SIMD, the previous SIMD-free
profile, and the guarded bulk candidate.

On M4 Max with equal inputs at 1 MiB, the automatic SIMD-free profiles
produced these rates in MiB/s. Parentheses give the direct speedup
against plain SIMD. The two JavaScript engines use separately paired
controls, and Wago rotates the profiles together.

| Runtime | PCM residual | Luma blend | Bitmap difference |
| --- | ---: | ---: | ---: |
| V8 | 235,657 (5.16×) | 78,276 (1.66×) | 235,655 (5.07×) |
| JavaScriptCore | 240,037 (5.19×) | 75,421 (1.69×) | 240,904 (5.08×) |
| Wago | 71,489 (2.69×) | 52,302 (2.03×) | 68,167 (2.66×) |

PCM residual and luma blend with separate inputs ran at 0.97–1.02× the
previous packed SWAR build across both sizes. Bitmap difference gained
100–136× against the previous SIMD-free profile with separate inputs,
where the new guarded loop removes vector allocations. Its separate-input
throughput reached 0.61–0.68× plain SIMD. The host ran on AC power with
background VM activity. [Indexed raw timings and summaries](equal-swar-results/indexed-arm64.tar.gz).

On the same host with equal inputs at 1 MiB, the three-stream masked
delta compiled to a zero fill. It reached **238,522 MiB/s on V8**,
**231,325 on JavaScriptCore**, and **72,522 on Wago**, or **6.88×,
6.27×, and 3.64×** plain SIMD. RAID parity eliminated the memory
operation entirely when the two update streams matched. Across the
three maps and both buffer sizes, separate inputs measured 0.98–1.02×
the packed SWAR control. [Three-stream raw timings and summaries](equal-swar-results/bitwise-arm64.tar.gz).

The opt-in AMD64 builds also passed the same checks and ran on a Ryzen
9 5950X with Node 26.4.0, Bun 1.4.0, and Wago `227dfd64`. At 1 MiB
with equal inputs, Wago's SIMD-free PCM residual and bitmap difference
reached **59,463 MiB/s (3.85× plain SIMD)** and **59,742 MiB/s (3.97×)**.
Masked delta reached **61,167 MiB/s (3.90×)** on Wago, **19,132
MiB/s (0.67×)** on V8, and **18,774 MiB/s (0.82×)** on JavaScriptCore.
The JavaScript engines also skipped the memory operation for equal-input
RAID parity. The captured AMD64 profiles remain opt-in.
[Ryzen raw timings and summaries](equal-swar-results/ryzen-5950x-x64.tar.gz).

```sh
atock -t build -- npm run build:transform
export AS_SIMD_EQUAL_INPUT_SUITE=equal-indexed-swar-bulk
atock -t test -- sh corpora/bulk-memory/equal-inputs.sh arm64 build
atock -t bench -d 'as-simd: equal-input SWAR maps' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure build/twitter.min.json "$WAGO_STREAM_RUNNER"
for layout in separate equal; do
  if [ "$layout" = equal ]; then export AS_SIMD_INPUT_ALIAS=equal
  else unset AS_SIMD_INPUT_ALIAS; fi
  AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
    build/twitter.min.json "build/$AS_SIMD_EQUAL_INPUT_SUITE/results/arm64/$layout"
done
```

Use the [pinned Twitter payload](../cohort#reproduce). Set
`AS_SIMD_BULK_EQUAL_INPUTS=0` to disable the shortcut or `1` to try it on
another runtime. Replay the archive using the corresponding layout
directory and the same reporting environment.

## Equal inputs in nested SIMD masks

The ARM64 speed profiles evaluate nested bitwise expressions,
including `v128.not` and `v128.bitselect`, as truth tables over up to
four distinct input streams. Repeated loads from one cursor share a
truth-table column. For every pair of equal pointers, the pass checks
whether the restricted table is constant or equals an input column.
Equal foreground and background turn the compositing loop into a copy.
Equal versions of a bitmap turn its masked change loop into a zero fill.
All original spans must be in bounds, including streams that the bulk
operation no longer reads. The copy guard preserves forward overlap.

Set `AS_SIMD_BULK_EQUAL_BITWISE=1` to use just the previous three-stream
pass or `tree` to try the new pass on other targets. The corpus compares
plain SIMD, the two transform profiles, and handwritten copy and fill
branches.
Both timing orders cover equal and separate inputs at 64 KiB and 1 MiB.
The transform tests also cover a four-source mask, shifted overlap,
and partial output before a trap in a dropped input stream.

At 1 MiB on M4 Max with equal inputs, rates count MiB/s of one input
span. Ratios compare directly with plain SIMD.

| Runtime | Composite copy | Masked-change fill |
| --- | ---: | ---: |
| V8 | 78,480 (2.20×) | 239,400 (6.90×) |
| JavaScriptCore | 74,883 (2.17×) | 228,981 (6.53×) |
| Wago | 53,948 (2.72×) | 72,085 (3.73×) |

At 1 MiB the equal-input rates were within 0.8% of the handwritten
branches on all three runtimes. Separate aligned inputs stayed within
1.7% of the previous transform at both sizes. The archived rates are
paired with the same source and buffer placement in opposite process
orders. [Aligned receipts and summaries](equal-native-layout-results/arm64-mask-trees.tar.gz).

With all buffers shifted by one byte, the corresponding 1 MiB fill
reached 236,039 MiB/s on V8 (7.60× plain SIMD), 222,250 on
JavaScriptCore (7.08×), and 72,181 on Wago (3.76×).
The largest separate-input loss versus the prior transform at that
placement was 0.9%, and the largest gain was 2.8%. All equal-input cases
were within 2% of handwritten at both sizes. The ARM64 defaults matched
the measured Wasm byte for byte. The 24-program native cohort also
matched the prior three-stream builds byte for byte on each runtime.
[Misaligned receipts and summaries](equal-native-layout-results/arm64-mask-trees-phase-1.tar.gz).

```sh
export AS_SIMD_EQUAL_INPUT_SUITE=equal-mask-trees
root=build/$AS_SIMD_EQUAL_INPUT_SUITE
input=build/twitter.min.json
atock -t build -- npm run build:transform
atock -t test -- sh corpora/bulk-memory/equal-inputs.sh arm64 build
atock -t test -- sh corpora/bulk-memory/equal-inputs.sh arm64 verify-default
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: nested SIMD mask alias folding' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure "$input" "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INPUT_ALIAS=equal node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/equal"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/separate"
```

For the misaligned batch, export `AS_SIMD_BUFFER_PHASE=1` and
`AS_SIMD_EQUAL_INPUT_RESULTS="$root/results/arm64-phase-1"` before measuring.
Use that results path and the same phase when reporting.

## Four-source maps without SIMD

`AS_SIMD_WORD_WIDE_MAPS=1` lowers pointwise maps with four sources to
64-bit loads, lane-local operations, and stores. The checked loop
processes several records per iteration.
Its ordered tail reads the complete record before storing either half.
With bulk memory enabled, the alias proof covers all sixteen rows of a
four-input Boolean expression. Equal versions can zero a masked change
stream. Equal sources or equal masks can turn compositing into a copy.
The bulk shortcut checks all five original spans before dropping any load.

The suite covers pointer-walking change detection and indexed compositing
with a named complement mask. It compares the previous SIMD-free
profile, the new SIMD-free map, plain SIMD, and handwritten SIMD with
alias shortcuts. The checker compares complete memory and trap behavior
and validates the two SIMD-free binaries with SIMD disabled.

At 1 MiB on M4 Max, the compositor reached the following input MiB/s.
Ratios use each runtime's matched comparison.

| Runtime | Separate-input compositor | vs prior SIMD-free | vs plain SIMD | Equal-input compositor | vs handwritten |
| --- | ---: | ---: | ---: | ---: | ---: |
| V8 | 11,186 | 129.26× | 0.545× | 77,202 | 0.992× |
| JavaScriptCore | 11,081 | 110.28× | 0.527× | 74,993 | 0.985× |
| Wago | 9,035 | 129.17× | 0.567× | 43,856 | 0.971× |

The equal-input change detector compiled to a fill and reached
232,508 MiB/s on V8, 237,774 on JavaScriptCore, and 73,988 on Wago.
These are 10.22×, 9.73×, and 4.60× plain SIMD and within 0.2% of
handwritten at 1 MiB. The four-source setting remains opt-in.
With separate inputs, this change detector was already allocation-free
in the old profile. Its 1 MiB rate moved by +0.6% on V8, −7.6% on
JavaScriptCore, and −13.8% on Wago.
[Paired samples and hash-checked summaries](equal-swar-results/arm64-wide-maps.tar.gz).

ARM64 speed builds now use the packed loop for indexed four-source
bitwise selection. For pointer-walking four-source bitwise maps, they
prepend the guarded alias shortcuts and keep the original SIMD-free
loop for separate inputs. Both profiles preserve forward overlap and
partial writes before traps. A separate fixture also checks the live
cursors and block counter after the shortcut.

At 1 MiB the selected profile measured the following MiB/s of one
input span on M4 Max. Parentheses compare the separate-input
compositor with the prior SIMD-free profile and the equal-input fill
with plain SIMD.

| Runtime | Separate-input compositor, aligned | Equal-input fill, aligned | Equal-input fill, one-byte offset |
| --- | ---: | ---: | ---: |
| V8 | 10,918 (126.81×) | 235,299 (10.30×) | 229,807 (11.84×) |
| JavaScriptCore | 11,213 (110.86×) | 236,023 (9.65×) | 234,716 (11.49×) |
| Wago | 9,083 (129.78×) | 73,818 (4.63×) | 72,950 (4.89×) |

Separate-input change detection ran at 0.989–1.018× the prior
SIMD-free profile across both placements, both sizes and all engines.
The aligned 1 MiB equal-input fills matched handwritten within 0.4%.
The selected benchmarks matched the normal ARM64 builds byte for byte.
[Paired samples and verified summaries](equal-swar-results/arm64-wide-maps-selected.tar.gz).

Set `AS_SIMD_WORD_WIDE_MAPS=0` to compare the prior SIMD-free profile,
or use `selected` to request the ARM64 scheduling rules explicitly.
To rebuild the selected comparison, export
`AS_SIMD_WIDE_MAP_CANDIDATE=selected` and
`AS_SIMD_EQUAL_INPUT_MODULES=build/equal-wide-selected` before running the
same build and measurement steps. Repeat the measurement with
`AS_SIMD_BUFFER_PHASE=1` for misalignment and use
`AS_SIMD_EQUAL_INPUT_RESULTS` to give each phase its own output directory.
Use the same phase and module directory when reporting.

```sh
export AS_SIMD_EQUAL_INPUT_SUITE=equal-wide-words
root=build/$AS_SIMD_EQUAL_INPUT_SUITE
input=build/twitter.min.json
atock -t build -- npm run build:transform
atock -t test -- sh corpora/bulk-memory/equal-inputs.sh arm64 build
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$root/wago-build"
atock -t bench -d 'as-simd: four-source SIMD-free maps' -- \
  sh corpora/bulk-memory/equal-inputs.sh arm64 measure "$input" "$root/wago-build/wago"
AS_SIMD_BUFFER_PHASE=0 AS_SIMD_INPUT_ALIAS=equal node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/equal"
AS_SIMD_BUFFER_PHASE=0 node corpora/stream-cursors/report-tiles.mjs \
  "$input" "$root/results/arm64/separate"
```
