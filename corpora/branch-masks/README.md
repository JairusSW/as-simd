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
| V8 | 11,325 → 26,395 (2.35×) | 12,046 → 33,904 (2.81×) |
| JavaScriptCore | 15,571 → 26,068 (1.68×) | 17,396 → 32,546 (1.84×) |
| Wago | 12,948 → 22,890 (1.77×) | 13,888 → 27,463 (1.98×) |

The default builds were 1.27–2.10× as fast as the handwritten four-way
bitmask loop at 64 KiB. At 1 KiB, Wago gained about 11% over plain SIMD,
where the fixed host call cost accounts for more of each timed call.
The first capture includes the existing 32-bit bitmask sentinel and the
prior optimizer. It timed V8 with `i64.ctz` before the inline lowering
was added. [All sizes, raw timings, and host snapshots](results/arm64-packed).

### Inline counting on V8

On the tested ARM64 V8 build, TurboFan lowered `i64.ctz` to a helper
call. Since `(word - 1) & ~word` has one set bit for each trailing zero
in `word`, subtracting its leading-zero count from 64 returns the same
result, including 64 for an empty word. The ARM64 V8 profile emits this
form and its machine code uses inline `clz`.

At 64 KiB, the inline count improved throughput over the `i64.ctz`
schedule by 1.53× for string events and 1.85× for line breaks under
normal V8 tiering. Forced TurboFan showed 1.51× and 1.85×. The same
compiler output reached 3.84× plain SIMD on the 1 MiB line-break case
under normal tiering. [V8 tier comparisons and raw timings](results/arm64-v8-count).

## Reproduce

Use AssemblyScript 0.28.20 and the pretty Twitter JSON at json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Build the [Wago stream runner](../stream-order#reproduce)
at revision `40aa8e2f4d6be40040bc2dca142cf85482c389a0` and set
`WAGO_RUNNER` to its output path. The build checks output equality and
compares the default ARM64 binaries byte for byte with their measured variants.
Set `AS_SIMD_PACKED_LANE_SENTINEL=0` for the prior optimizer or
`AS_SIMD_PACKED_LANE_COUNT=ctz` to keep `i64.ctz` in the V8 profile.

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

The V8 tier comparison uses the same build:

```sh
out=build/corpora/packed-lane/v8-results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: ARM64 V8 inline lane count' -- \
  sh corpora/branch-masks/packed.sh measure-v8 arm64 "$payload" "$out"
node corpora/branch-masks/report-packed.mjs arm64 "$payload" "$out" v8-tiers
```

Extract the results archive into the output directory to replay the reported
rates. The reporter verifies the input and module hashes and the Wago revision.
