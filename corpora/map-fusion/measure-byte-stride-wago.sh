#!/bin/sh
set -eu

runner=${1:?Wago runner}
wasm=${2:?Wasm directory}
input=${3:?input fixture}
target=${4:?arm64 or x64}
output=${5:?results directory}
revision=${6:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
mkdir -p "$output"

for placement in separate alias; do
  for order in forward reverse; do
    if [ "$order" = forward ]; then
      first="$wasm/$target-wago-control.wasm"
      second="$wasm/$target-wago-auto.wasm"
    else
      first="$wasm/$target-wago-auto.wasm"
      second="$wasm/$target-wago-control.wasm"
    fi
    "$runner" "$first" "$second" "$input" "$placement" "$target" "$revision" \
      > "$output/$target-$placement-$order.jsonl"
  done
done
