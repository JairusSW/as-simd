# Fusing UTF-16 structural comparisons

The lane-equality transform recognizes a group of integer SIMD equality
comparisons on one vector. When the accepted values contain every
combination of their varying bits, the transform tests the fixed bits
with one mask and one comparison. It also recognizes the intersection
of the complementary inequalities. When a wrapping subtraction
exposes that pattern, it can apply the same check after the subtraction.
One extra literal can share the reduction when that costs fewer
operations than the original comparisons.

For example, subtracting U+005B from the four JSON brackets produces
0, 2, 32, and 34. A mask that ignores just bits 1 and 5 recognizes
those values exactly. The resulting bracket predicate uses one
subtraction, one mask, and one equality. The closing-only class can
ignore bit 5 directly. Both rules compare full UTF-16 units.

The AssemblyScript corpus exercises the original predicates, the
transform, and equivalent handwritten masked checks. Its correctness
check walks every UTF-16 unit through all eight vector lanes at an
unaligned address. The transform test also covers i32 lanes, wrapping
comparisons, and trapping loads. The ARM64 and AMD64 V8, JavaScriptCore,
and Wago speed profiles enable halfword folding in native and SIMD-free
builds. Set `AS_SIMD_LANE_EQUALITY=1` to include 32-bit lanes, or
`AS_SIMD_LANE_EQUALITY=0` to disable folding.

The SIMD-free transform uses the same set analysis on builtin
bitmask expressions. It keeps the lane matches in two GP words and
can count both with a single population count when the program only
needs the count. The comparison and combined mask still publish the
same fallback high words. The SIMD-free corpus exercises both count
and mask lowering, and validates the resulting modules with Wasm SIMD
and relaxed SIMD disabled.

## M4 Max results

At 1 MiB, the two-order rates below are in MiB/s. The native columns
use the direct pair against stock SIMD. The handwritten ratio uses
the separate handwritten pair on V8 and JavaScriptCore. Wago samples
all profiles in the same rounds.

| Engine | Structural stock → folded | Structural vs handwritten | Closing stock → folded |
| --- | ---: | ---: | ---: |
| V8 | 10,597 → 18,340 | 1.16× | 15,072 → 20,569 |
| JavaScriptCore | 12,113 → 15,627 | 0.99× | 15,922 → 18,851 |
| Wago | 12,169 → 17,299 | 1.14× | 15,971 → 19,914 |

On SIMD-free builds, the folded structural count reached
6,755 MiB/s on V8 (2.32× its SIMD-free control), 9,130 MiB/s on
JavaScriptCore (2.52×), and 5,613 MiB/s on Wago (2.94×).
The closing count reached 14,922 MiB/s (2.86×), 15,811 MiB/s (2.48×),
and 14,620 MiB/s (4.08×), respectively. All three SIMD-free modules
and the stock SIMD control rebuilt byte for byte after restoring the observable inequality
scratch state. [Raw 64 KiB and 1 MiB receipts](structural-arm64.tar.gz).

The three native ARM64 defaults rebuild the measured structural
modules byte for byte. The SIMD-free defaults likewise match the measured
count module on V8, JavaScriptCore, and Wago. ARM64 Wago keeps the three
separate comparisons in the complete JSON terminator scanner. That
scanner rebuilds byte for byte against the control after the restriction.

## Ryzen 9 5950X results

These are the two-order rates at 1 MiB, in MiB/s.

| Engine | Structural stock → folded | Structural vs handwritten | Closing stock → folded |
| --- | ---: | ---: | ---: |
| V8 | 7,941 → 26,795 | 2.08× | 15,191 → 29,094 |
| JavaScriptCore | 19,849 → 26,258 | 1.16× | 22,133 → 30,078 |
| Wago | 14,760 → 24,103 | 1.44× | 16,855 → 24,408 |

SIMD-free structural counts gained 2.66× on V8, 3.19× on
JavaScriptCore, and 2.71× on Wago over their matched SIMD-free control.
The folded counts reached 4,141, 4,829, and 4,272 MiB/s in those same
pairs. [Ryzen receipts and per-case summaries](structural-ryzen.tar.gz).

The AMD64 defaults reproduce the measured native and SIMD-free modules.
Both architectures' 24-program native and SIMD-free cohorts are
byte-identical with folding on or off and passed their output checks.

```sh
out=build/utf16-structural
words=build/utf16-structural-words
wago=build/utf16-structural-wago
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
atock -t build -- npm run build:transform
atock -t test -- node transform/__tests__/lane-equality.test.mjs
atock -t build -- sh corpora/utf16-classes/build-structural.sh "$out"
atock -t build -- sh corpora/utf16-classes/build-structural-words.sh "$words"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/utf-length/swar-runs/wago.go "$revision"
node corpora/utf16-classes/structural-fixtures.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json "$out/inputs"
atock -t bench -d 'as-simd: fused UTF-16 structural comparisons' -e 3m -- \
  sh corpora/utf16-classes/measure-structural.sh "$out" "$wago/wago" "$revision" "$words"
node corpora/utf16-classes/report-structural.mjs arm64 "$out" "$out/inputs" "$revision" "$words"
```

Use the Classic source preparation to pin the input to json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. Pass its Twitter fixture
to the fixture builder in place of the sibling checkout's live file.
The SIMD-free timing uses the same ARM64 module built with the V8 profile
on all three engines. Set `AS_SIMD_ENGINE` during the SIMD-free build to
select a different profile.
