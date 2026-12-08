# Fast fixed-width decimal folds in json-as

The Canada parser uses a checked base-10 fold on UTF-16 digits. The transform
recognizes its arithmetic and invalid-input return from the Wasm body. It uses
the same checks and folds each four-digit word with one multiply. The SIMD
variant also recognizes adjacent eight-byte loads for an eight-digit call and
combines them into a 16-byte vector load and signed 16-bit dot product. It keeps
the original argument evaluation when the loads have distinct bases, when
memory is shared or when their addresses are unproven.

Set `AS_SIMD_DECIMAL_FOLD=gp` or `AS_SIMD_DECIMAL_FOLD=simd` to try the two
schedules. The measured SIMD variant kept the GP fold for four digits and
for calls without an eligible load pair. Both settings remain opt-in.

## Complete Canada model

The table shows MiB/s of input JSON for the existing transform and the new
GP schedule, using the same typed parser and compiler. The JS results combine
matched medians from opposite process orders. The handwritten variants read
all 14 fractional digits of common coordinate layouts and leave the decimal
to binary64 conversion unchanged.

| Engine | Existing transform → GP | GP speedup | Best handwritten speedup |
|---|---:|---:|---:|
| Ryzen V8 | 494 → 502 | 1.020× | 1.022× |
| Ryzen JavaScriptCore | 465 → 485 | 1.030× | 1.065× |
| Ryzen Wago | 375 → 385 | 1.025× | 1.040× |
| M4 Max V8 | 1,105 → 1,130 | 1.022× | 1.043× |
| M4 Max JavaScriptCore | 1,172 → 1,223 | 1.032× | 1.072× |

The automatic SIMD candidate gained about 1–2% against the current transform
across the tested engines. The GP variant reached 1.04× plain SIMD on Ryzen
JavaScriptCore and 1.06× on M4 JavaScriptCore in the matched comparisons.
The M4 used the same Wasm and was running on battery with desktop and test
activity. The independent integer oracle covers all UTF-16 values in every
tested lane and exercises the end of linear memory. The model check reads
all 111,126 materialized coordinates through the typed arrays and compares
their binary64 values to the host JSON parser, in addition to checking exact
serialized output. [Ryzen V8](../../results/hub-json-number-current-gp-node-forward.jsonl),
[Ryzen JavaScriptCore](../../results/hub-json-number-current-gp-bun-forward.jsonl),
[Ryzen Wago](../../results/hub-json-number-wago-forward.jsonl),
[M4 V8](../../results/arm64-json-number-current-gp-node-forward.jsonl),
[M4 JavaScriptCore](../../results/arm64-json-number-current-gp-bun-forward.jsonl).

## Reproduce

Use AssemblyScript 0.28.20 and a sibling json-as checkout with dependencies
installed. The build stages json-as commit
`05a114f0f7223ee59513ea6c56a856933496fa58` into the ignored build directory.

```sh
npm run build:transform
sh corpora/json-as/decimal-fold/build.sh x64
models=build/corpora/json-window/models
payloads=build/corpora/json-window/upstream/assembly/__benches__/payloads
out=build/json-number/results
python3 ~/benchmark-lock.py --wait --owner 'as-simd: Canada decimals' -- \
  sh corpora/json-as/decimal-fold/measure.sh build/json-number "$payloads" "$models" hub "$out"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: handwritten decimals' -- \
  sh corpora/json-as/decimal-fold/measure.sh build/json-number "$payloads" "$models" hub "$out" '' hand
node corpora/json-as/decimal-fold/report.mjs build/json-number "$payloads/canada.min.json" "$out"
```

For Wago, compile the [typed model runner](../window-scan#reproduce) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and give the binary path as the
sixth argument to the first measurement command. Use `arm64` as the host
argument for the M4 replay. Pass `corpora/results` as the final reporter
argument to verify the archived Wasm and input hashes.
