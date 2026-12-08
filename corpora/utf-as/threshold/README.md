# Whole-document UTF-8 decoding

The installed utf-as decoder checks whether four vectors are all ASCII, then checks whether any byte exceeds `0xf4` on the non-ASCII path. The existing transform already implements the second check with a byte-wise maximum. The `AS_SIMD_SHARE_BYTE_THRESHOLD=1` experiment reuses the same maximum for both checks. It proves that the checked vectors agree and that the ASCII branch exits before the second check. The `AS_SIMD_FAST_SIGN_TESTS=1` experiment replaces a zero comparison on a lane bitmask with a sign mask and a boolean SIMD reduction.

The build pins utf-as at `ed2a0b277ac90850c644b6d5f99c4f6c139a0345`. Plain, control and automatic builds use the original installed source. A handwritten comparison edits only a staged copy. The correctness runner compares full output for valid text and the decoder's existing behavior for malformed bytes, overlapping buffers and inputs crossing SIMD chunk boundaries.

## Results

Throughput in MiB/s of UTF-8 input on the complete Twitter file. The rates combine the median durations of fresh processes with reversed module order. Columns after the current transform toggle the two experimental rules separately and together. The M4 ran on battery and Hub had some concurrent compilation and indexing activity.

| Engine | Current transform | Shared maximum | Boolean sign test | Both |
| --- | ---: | ---: | ---: | ---: |
| Ryzen V8 | 10,756 | 10,886 | 10,648 | 10,791 |
| Ryzen JavaScriptCore | 11,331 | 11,312 | 11,170 | 11,146 |
| Ryzen Wago | 8,131 | 8,157 | 7,996 | 8,007 |
| M4 V8 | 10,904 | 11,008 | 10,851 | 11,135 |
| M4 JavaScriptCore | 10,519 | 10,579 | 10,751 | 10,856 |

For the JS columns, each candidate has its own paired control and the table shows one representative rate for the current transform. Use the receipts or report for ratios from the matched pairs. On the three documents, sharing alone was within about 1% of the current transform. It matched the handwritten implementation on Ryzen within 1% when both were compiled through the same transform. The boolean test lowered Ryzen ASCII throughput by about 5–7% in the synthetic sentence. The combined rules improved Twitter throughput on M4 V8 by 2.1% and JavaScriptCore by 3.2%. The rules remain opt-in.

[Ryzen V8](../../results/hub-utf-threshold-payloads-0-share-node-forward.jsonl), [Ryzen JavaScriptCore](../../results/hub-utf-threshold-payloads-0-sign-bun-forward.jsonl), [Ryzen Wago](../../results/hub-utf-threshold-wago-forward.jsonl), [M4 V8](../../results/arm64-utf-threshold-payloads-0-both-node-forward.jsonl), [M4 JavaScriptCore](../../results/arm64-utf-threshold-payloads-0-both-bun-forward.jsonl).

## Reproduce

Build from the repository root with the [pinned compiler](../../README.md#build-the-24-standalone-programs) and the sibling utf-as and json-as checkouts. The capture uses the minified Canada, CITM and Twitter JSON payloads as UTF-8 documents. Substitute `arm64` for both `x64` and `hub` on the M4.

```sh
npm run build:transform
sh corpora/utf-as/threshold/build.sh x64
payloads=../json-as/assembly/__benches__/payloads
python3 ~/benchmark-lock.py --wait --owner 'as-simd: UTF-8 threshold checks' -- \
  sh corpora/utf-as/threshold/measure.sh build/corpora/utf-threshold/x64 \
  "$payloads" hub build/utf-threshold/results
node corpora/utf-as/threshold/report.mjs hub "$payloads" build/utf-threshold/results
```

For Wago, copy `wago.go` to a temporary Go module with a replacement pointing to the Wago checkout at `227dfd64ddb3760ae8547eb69a27da38c6cd8676`. Build with `go build -mod=mod -o utf-threshold-wago .`. Give the runner the Wasm directory, payload directory, `check`, `forward` or `reverse`, and the Wago revision. Save both benchmark orders as `hub-utf-threshold-wago-forward.jsonl` and `hub-utf-threshold-wago-reverse.jsonl`.
