# Fusing UTF-16 structural comparisons

The lane-equality transform recognizes a group of integer SIMD equality
comparisons on one vector. When the accepted values contain every
combination of their varying bits, the transform tests the fixed bits
with one mask and one comparison. It also recognizes the intersection
of the complementary inequalities. When a wrapping subtraction
exposes that pattern, it can apply the same check after the subtraction.

For example, subtracting U+005B from the four JSON brackets produces
0, 2, 32, and 34. A mask that ignores just bits 1 and 5 recognizes
those values exactly. The resulting bracket predicate uses one
subtraction, one mask, and one equality. The closing-only class can
ignore bit 5 directly. Both rules compare full UTF-16 units.

The AssemblyScript corpus exercises the original predicates, the
transform, and equivalent handwritten masked checks. Its correctness
check walks every UTF-16 unit through all eight vector lanes at an
unaligned address. The transform test also covers i32 lanes, wrapping
comparisons, and trapping loads. Enable the experiment with
`AS_SIMD_LANE_EQUALITY=1`.

```sh
out=build/utf16-structural
wago=build/utf16-structural-wago
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
atock -t build -- npm run build:transform
atock -t test -- node transform/__tests__/lane-equality.test.mjs
atock -t build -- sh corpora/utf16-classes/build-structural.sh "$out"
atock -t build -- sh corpora/json-as/digit-runs/build-wago.sh "$wago" corpora/utf-length/swar-runs/wago.go "$revision"
node corpora/utf16-classes/structural-fixtures.mjs ../json-as/assembly/__benches__/payloads/twitter.min.json "$out/inputs"
atock -t bench -d 'as-simd: fused UTF-16 structural comparisons' -e 3m -- \
  sh corpora/utf16-classes/measure-structural.sh "$out" "$wago/wago" "$revision"
```

Use the Classic source preparation to pin the input to json-as
`05a114f0f7223ee59513ea6c56a856933496fa58`. Pass its Twitter fixture
to the fixture builder in place of the sibling checkout's live file.
