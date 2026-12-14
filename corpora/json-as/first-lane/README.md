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

The rewrite retains the original predicate, reuses its local, and runs
in the arm where at least one lane matches. With the branch schedule it
can also start from an arbitrary vector tested by `v128.any_true`, then
locate the first nonzero lane from an integer comparison to zero. If
the mask uses smaller lanes, it scales the index to match that mask.
A raw sign mask, an intervening assignment to the vector, or a mask
that skips comparison lanes keeps the original code. The transform
tests exercise both word halves, all byte patterns, and the no-match
path.

The Classic build uses json-as main `05a114f0` and the pinned compiler and
Binaryen options from the [full comparison](../classic). JavaScript checks
the parsed model against the independent oracle and compares exact serialized
bytes before every timing pair. Wago checks the serialized bytes and syntax
against the native profile. Both use opposite process orders.

## M4 Max results

Typed parse throughput ratios are against the current as-simd build.
The JavaScript columns combine the paired median ratios from the two
process orders. The Wago columns use the geometric mean of the median
throughput from each order.

| Runtime | Layouts completed | Two GP words | Packed single word |
| --- | ---: | ---: | ---: |
| V8 | 5/5 | 0.977× | 0.986× |
| JavaScriptCore | 5/5 | 1.012× | 0.991× |
| Wago | 3/5 | 0.975× | 0.981× |

Packed Poet parsing on JavaScriptCore rose from 4,137 to 4,314 MiB/s,
with a 3–5% gain in each order. GitHub Events parsing lost 3–12% in the
same comparison. Both schedules remain opt-in. The current transform
was within about 1% of stock json-as on aggregate typed parse in the
JavaScript comparisons. Wago aborted during repeated Twitter calls and
completed CITM Catalog, GitHub Events, and Poet. The capture ran on AC
with background VM activity. [Summary and raw captures](results/arm64).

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

To replay the published rates, extract the raw archive into the results
directory and run the reporter against the rebuilt Wasm.
