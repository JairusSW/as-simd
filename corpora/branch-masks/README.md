# Branchless first-lane search

The string-event and line-break programs sum the first matching byte position
in each 16-byte packet. The source checks whether any lane matches, then
counts trailing zeros in the bitmask. An empty packet contributes 16.

The ARM64 optimizer packs two complete byte flags into each byte of one
64-bit word. A signed shift maps the adjacent flags to `0`, `15`, `-16`,
or `-1`. Signed narrowing preserves those values, so `i64.ctz / 4` gives
the position. For the empty word, `i64.ctz(0)` is 64 and the same formula
returns 16. Halfword and word masks can narrow directly to the same packed
representation. The optimizer retains the original vector producer and
any observable vector-local write. It requires the miss value to equal
the number of lanes. The resulting loop uses the existing four-way unroller.

## M4 Max results

At 64 KiB, each cell gives plain SIMD → optimized throughput in MiB/s.
JavaScript ratios combine paired medians from opposite process orders.
Wago rates combine the median throughput from each rotated profile order.
The machine was on AC with active background virtualization.

| Runtime | String events | Line breaks |
| --- | ---: | ---: |
| V8 | 11,176 → 16,809 (1.52×) | 11,736 → 18,047 (1.53×) |
| JavaScriptCore | 15,571 → 26,068 (1.68×) | 17,396 → 32,546 (1.84×) |
| Wago | 12,948 → 22,890 (1.77×) | 13,888 → 27,463 (1.98×) |

The same rule was 1.12–1.56× as fast as the handwritten four-way
bitmask loop at 64 KiB. At 1 KiB, the gain over plain SIMD ranged from
11% in Wago to approximately 2× in JavaScriptCore. The receipts also
include the existing 32-bit bitmask sentinel and the prior optimizer.
[All sizes, raw timings, and host snapshots](results/arm64-packed).

## Reproduce

Use AssemblyScript 0.28.20 and the pretty Twitter JSON at json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Build the [Wago stream runner](../stream-order#reproduce)
at revision `40aa8e2f4d6be40040bc2dca142cf85482c389a0` and set
`WAGO_RUNNER` to its output path. The build checks output equality and
compares the default ARM64 binaries byte for byte with the measured build.
Set `AS_SIMD_PACKED_LANE_SENTINEL=0` for the previous schedule.

```sh
npm run build:transform
node transform/__tests__/shared-mask.test.mjs
mkdir -p build
payload=build/twitter.pretty.json
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.pretty.json > "$payload"
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
out=build/corpora/packed-lane/results
sh corpora/branch-masks/packed.sh build arm64
python3 ~/benchmark-lock.py --wait --owner 'as-simd: branchless first lane' -- \
  sh corpora/branch-masks/packed.sh measure arm64 "$payload" "$out" "$WAGO_RUNNER" "$revision"
node corpora/branch-masks/report-packed.mjs arm64 "$payload" "$out" "$revision"
```

Extract the results archive into the output directory to replay the reported
rates. The reporter verifies the input and module hashes and the Wago revision.
