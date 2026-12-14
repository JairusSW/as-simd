#!/bin/sh
set -eu
target=${1:?target architecture}
fixture=${2:?record fixture}
out=${3:?result directory}
length=${4:-65536}
root=build/corpora/vector-equality
mkdir -p "$out"
for order in forward reverse; do
  for runner in node bun; do
    engine=v8
    if [ "$runner" = bun ]; then engine=jsc; fi
    modules="$root/full-$target-$engine"
    for control in plain direct control hand; do
      set -- "$modules/$control.wasm" "$modules/auto.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-$control-$order.jsonl"
    done
  done
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
    > "$out/wago-$order-host.json"
  AS_SIMD_STREAM_SWEEP_BYTES="$length" "$root/full-wago-runner/wago" "$root/full-$target-wago" "$fixture" \
    "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 full-equality > "$out/wago-$order.jsonl"
done
