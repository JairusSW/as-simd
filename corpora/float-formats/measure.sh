#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
runner=${1:?Wago stream runner}
results="$out/results"
mkdir -p "$results"
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
for size in 65536 1048576; do
  for order in forward reverse; do
    if [ "$order" = forward ]; then set -- plain simd; else set -- simd plain; fi
    for runtime in node bun; do
      "$runtime" corpora/applications/run.mjs "$out/bench/$1.wasm" "$out/bench/$2.wasm" "$out/input.bin" "$size" \
        > "$results/$runtime-$order-$size.jsonl"
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$out/bench" "$out/input.bin" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 float-formats > "$results/wago-$order-$size.jsonl"
  done
done
