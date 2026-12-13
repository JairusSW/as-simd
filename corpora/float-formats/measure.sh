#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
runner=${1:?Wago stream runner}
suite=float-formats
modules="$out/bench"
results="$out/results"
base=plain
candidate=simd
if [ "${2:-}" = swar ]; then
  suite=float-formats-swar
  modules="$out/decode"
  results="$out/swar-results"
  base=prior
  candidate=swar
fi
mkdir -p "$results"
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
for size in 65536 1048576; do
  for order in forward reverse; do
    if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
    for runtime in node bun; do
      "$runtime" corpora/applications/run.mjs "$modules/$1.wasm" "$modules/$2.wasm" "$out/input.bin" "$size" \
        > "$results/$runtime-$order-$size.jsonl"
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$modules" "$out/input.bin" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/wago-$order-$size.jsonl"
  done
done
