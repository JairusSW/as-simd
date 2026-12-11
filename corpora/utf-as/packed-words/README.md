# SIMD-free validation of complete UTF-8 documents

The transform recognizes the exact utf-as validator and its imported SIMD
helpers. With SIMD disabled it checks complete 64-byte blocks in 64-bit integer
words. Three shifted lookbacks encode which lanes require a continuation.
Packed comparisons reject forbidden leads and the four restricted lead and
continuation pairs. ASCII windows bypass the byte classification.

A checked span is required before the transform can take the packed path.
The original tail still supplies the final validity check, writes to exported
scratch when required, and handles spans where an original memory access can
trap. The shared-memory and memory64 configurations retain the normal
translation.

The corpus compares six scalar schedules with the same input on each host.
The direct baseline translates the unchanged SIMD function through as-simd's
portable intrinsics. The word-local profile additionally enables the existing
generic local, expression and helper lowering. The handwritten library
baseline calls utf-as's own SIMD-free dispatcher. The grouped, sparse and wide
profiles use the new rule. The sparse profile skips ASCII word pairs inside a
dirty block. The wide profile also probes 128-byte ASCII groups at entry.

## Throughput

Twitter JSON in MiB/s, measured from nine samples in each of two opposite
module orders. All scalar columns ran with SIMD disabled.

| Host and engine | Plain SIMD | utf-as handwritten SWAR | Direct as-simd fallback | Automatic packed words |
| --- | ---: | ---: | ---: | ---: |
| M4 Max V8 | 15,784 | 7,761 | 59 | 9,148 |
| M4 Max JavaScriptCore | 21,912 | 8,357 | 70 | 9,960 |
| Ryzen V8 | 12,705 | 7,198 | 49 | 5,650 |
| Ryzen JavaScriptCore | 16,625 | 7,511 | 52 | 4,905 |
| Ryzen Wago | 17,615 | 4,868 | 35 | 3,882 |

The ARM64 and portable profiles skip ASCII pairs inside dirty blocks. The
x64 profile also probes the wider ASCII prefix. On Ryzen Wago, the wider
probe improved Canada from 21,574 to 42,883 MiB/s. On M4 V8, the sparse
schedule improved mixed-text throughput from 5,385 to 9,677 MiB/s over
grouped words. The native and handwritten controls use utf-as's public
dispatcher. The direct and optimized fallback builds call the same SIMD
body with its instructions lowered to integer operations.

The selected Wasm binaries match the default builds for the two targets.
Set `AS_SIMD_UTF8_SWAR_VALIDATION=0` to isolate the original fallback.
[Paired samples](results).

## Reproduce

Use AssemblyScript 0.28.20, the [pinned validator sources](../validator), and
sibling utf-as and json-as checkouts. For Wago, build the existing
[validator runner](../validator/wago.go) against revision
`227dfd64ddb3760ae8547eb69a27da38c6cd8676` and set
`UTF_WAGO_RUNNER` to the runner's path. All three engines pin the
benchmark input in the AssemblyScript heap before calling the validator.
The throughput tests use 1 MiB of source per round plus any partial
document needed to complete the round.

```sh
npm run build:transform
arch=x64
payloads=../json-as/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed UTF-8 validator build' -- \
  sh corpora/utf-as/packed-words/build.sh "$arch" "$payloads"
python3 ~/benchmark-lock.py --wait --owner 'as-simd: packed UTF-8 validator comparison' -- \
  sh corpora/utf-as/packed-words/measure.sh "$arch" "$payloads" "${UTF_WAGO_RUNNER:-}"
node corpora/utf-as/packed-words/report.mjs build/utf-fallback "$payloads" build/utf-fallback/complete
```

Use `arm64` on Apple Silicon. The build checks all Unicode scalar values and
65,536 adjacent byte pairs at twelve word and block positions, compares scratch
writes and traps with the direct baseline, and runs the public validator's
malformed-input checks. Pass `corpora/utf-as/packed-words/results` as the report's
last argument to verify the archived measurements against the input and Wasm
hashes.
