# Packed words across SIMD mask helpers

The AssemblyScript fixture tests ordinary SIMD helper calls in three
buffer loops. It sums structural byte masks over JSON text, counts blocks
with high UTF-8 bits, and counts groups of eight PCM16 samples that fall
within a quiet range. The handwritten build uses two 64-bit words per block.

`AS_SIMD_WORD_MASK_HELPERS=1` enables the SIMD-free compiler rule. It handles
same-source private helpers that take vector arguments and return a lane
mask, `any_true`, or `all_true`. The helper's straight-line vector operations
are lowered with the call's arguments so an eligible local can stay in two
integer words across the call. The correctness check exercises unaligned
loads, both ends of the PCM range, partial memory spans, and mask and
boolean returns.

## Reproduce

Use AssemblyScript 0.28.20 and the Twitter fixture from json-as revision
`05a114f0f7223ee59513ea6c56a856933496fa58`. Set `arch` to `arm64` or `x64`
and use the [Wago runner](../stream-order#reproduce) built against
`227dfd64ddb3760ae8547eb69a27da38c6cd8676`.

```sh
npm run build:transform
mkdir -p build
git -C ../json-as show 05a114f0f7223ee59513ea6c56a856933496fa58:assembly/__benches__/payloads/twitter.min.json > build/twitter.min.json
node corpora/mask-helpers/build.mjs "$arch"
node corpora/mask-helpers/check.mjs "build/mask-helpers/$arch"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: SIMD mask helpers' -- sh corpora/mask-helpers/measure.sh "$arch" build/twitter.min.json build/mask-helpers/results "$WAGO_STREAM_RUNNER"
node corpora/mask-helpers/report.mjs "$arch" build/twitter.min.json build/mask-helpers/results
```
