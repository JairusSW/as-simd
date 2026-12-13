# Locating the first SIMD string event

The string scanner first checks whether any lane matches. It then compresses
that mask before counting trailing zeros. The optimizer can locate the same
lane with either of two schedules:

- `AS_SIMD_FIRST_LANE_WORDS=branch` tests the low 64-bit word and uses the high
  word when the low word is empty.
- `AS_SIMD_FIRST_LANE_WORDS=packed` puts every lane indicator into one 64-bit
  word. For byte masks, pairs of full byte lanes look like signed halfwords.
  An arithmetic shift maps them to `0`, `15`, `-16`, or `-1`. Signed narrowing
  preserves those values and puts the two indicators in distinct nibbles.
  Halfword and word masks narrow directly.

The rewrite requires a proven full-lane comparison mask. It retains the
original predicate, reuses its local, and runs only in the arm where at least
one lane matches. A raw sign mask, an intervening assignment to the vector,
or a lane-width mismatch keeps the original code. The transform tests
exercise both word halves, all byte patterns, and the no-match path.

The Classic build uses json-as main `05a114f0` and the pinned compiler and
Binaryen options from the [full comparison](../classic). JavaScript checks
the parsed model against the independent oracle and compares exact serialized
bytes before every timing pair. Wago checks the serialized bytes and syntax
against the native profile. Both use opposite process orders.

## Reproduce

Build the [Classic modules and Wago runner](../classic#reproduction) first.
`WAGO_RUNNER` is the absolute path to the runner built at the recorded revision.

```sh
npm run build:transform
node transform/__tests__/shared-mask.test.mjs
sh corpora/json-as/first-lane/run.sh build
out=build/json-classic/first-lane/results
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Classic JSON first matching lane' -- \
  sh corpora/json-as/first-lane/run.sh measure "$out" "$WAGO_RUNNER" "$revision"
node corpora/json-as/first-lane/report.mjs "$out" "$revision"
```
