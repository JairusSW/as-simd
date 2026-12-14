#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/pixels-widen
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
wago=${1:-$out/wago-runner/wago}
mkdir -p "$out/results"
node -e 'const input = Buffer.from(Array.from({length: 256}, (_, i) => (i * 119) & 255)); process.stdout.write(input)' > "$out/input.bin"
export AS_SIMD_BUFFER_PHASE=0
for size in 131072 2097152; do
  for engine in v8 jsc; do
    runtime=node
    if [ "$engine" = jsc ]; then runtime=bun; fi
    for profile in simd hand control auto; do
      "$runtime" corpora/applications/run.mjs "$out/$engine/plain.wasm" "$out/$engine/$profile.wasm" \
        "$out/input.bin" "$size" > "$out/results/$engine-$size-$profile.jsonl"
    done
  done
  for order in forward reverse; do
    node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$out/results/wago-$size-$order-host.json"
    AS_SIMD_STREAM_SWEEP_BYTES=$size "$wago" "$out/wago" "$out/input.bin" "$order" "$revision" pixel-widen \
      > "$out/results/wago-$size-$order.jsonl"
  done
done
