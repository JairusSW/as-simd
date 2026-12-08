# Grouped ASCII in the utf-as validator

The utf-as SIMD validator loads four vectors and tests their combined sign bits.
On a clean block it incorporates any carry from the previous block and resets
that carry. The new transform recognizes this state transition and checks
two or four additional blocks at once. It preserves the final vector and pointer
locals and leaves dirty blocks and tails in the original loop. It only probes
within a verified private memory span. After a failed probe it waits 512 bytes
before trying again.

Enable the rule with `AS_SIMD_ASCII_RUNS=1` and the deployment architecture and
engine hints. The x64 V8 profile uses 128-byte groups. JavaScriptCore and ARM64
use 256-byte groups. x64 Wago uses 256-byte groups with an offset relative to
the original base address. The setting is opt-in because the mixed-text fixture
lost 4–12% against plain SIMD depending on the engine. Explicit settings
`2`, `4`, `offset2`, and `offset4` select the measured schedules.
`AS_SIMD_ASCII_RETRY=0` disables the retry delay.

## Complete validation rates

The table shows plain SIMD → selected automatic schedule in MiB/s. These are
complete UTF-8 validation calls over the minified documents. Each value is the
geometric mean of median rates from opposite module orders.

| Host and engine | Canada | CITM catalog | Twitter |
|---|---:|---:|---:|
| Ryzen V8 | 78,187 → 97,858 | 72,919 → 87,732 | 14,094 → 14,158 |
| Ryzen JavaScriptCore | 28,377 → 99,144 | 28,462 → 94,115 | 17,607 → 21,366 |
| Ryzen Wago | 47,106 → 90,772 | 45,446 → 85,839 | 19,759 → 20,714 |
| M4 Max V8 | 73,048 → 93,852 | 69,602 → 87,258 | 19,162 → 19,607 |
| M4 Max JavaScriptCore | 70,101 → 89,355 | 66,749 → 82,929 | 22,545 → 23,558 |

The selected automatic schedule was within 4.5% of the faster handwritten
width on all three documents and all five runtime and host combinations. It
was faster than both handwritten widths on the mixed-text fixture across
all five. The earlier half-GP, half-SIMD 256-byte probe was slower than the
best all-SIMD probe on all six Ryzen fixtures in both JS engines. On the dense
multilingual fixture, the selected schedules stayed within 1.5% of plain
SIMD. The M4 ran on battery with background desktop and compilation activity.
[Ryzen V8](../../results/hub-utf-validator-final-node-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-utf-validator-final-bun-forward.jsonl),
[Ryzen Wago](../../results/hub-utf-validator-final-wago-forward.jsonl),
[M4 V8](../../results/arm64-utf-validator-final-node-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-utf-validator-final-bun-forward.jsonl).

## Reproduce

From the as-simd root, use AssemblyScript 0.28.20 and sibling utf-as and json-as
checkouts. The build extracts utf-as revision
`ed2a0b277ac90850c644b6d5f99c4f6c139a0345` and keeps handwritten changes in
the ignored build tree. JavaScript uses Node's UTF-8 oracle for valid,
malformed and truncated input, including unaligned and random cases. A
Binaryen fixture checks all observable pointer and vector locals and that an
out-of-bounds access still traps. The build also checks the public
`UTF8.validateUnsafe` dispatcher with the rule enabled. Benchmark times are
for the full SIMD driver selected by that dispatcher on these inputs.

```sh
npm run build:transform
payloads=../json-as/assembly/__benches__/payloads
sh corpora/utf-as/validator/build.sh "$payloads" x64
dir=build/utf-clean
out=$dir/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 validation' -- \
  sh corpora/utf-as/validator/measure.sh "$dir" "$payloads" hub "$out"
node corpora/utf-as/validator/report.mjs "$dir" "$payloads" "$out"
```

Use `arm64` as the host argument to replay on M4. Both hosts used the same
Wasm for each measured schedule. Run the reporter with `corpora/results` as
its last argument to verify the original samples.

For Wago, build [wago.go](wago.go) in a temporary Go module against Wago
revision `227dfd64ddb3760ae8547eb69a27da38c6cd8676` using the
[corpus runner setup](../../stream-order#reproduce). Pass the binary's path
as the fifth argument to `measure.sh`. Wago verifies a valid and malformed
case for every document against Go's UTF-8 oracle. Its runner enlarges the
initial memory declaration before instantiation to match buffer placement
in the JS harness and records the hash of the original Wasm.
