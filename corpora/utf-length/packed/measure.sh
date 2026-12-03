#!/bin/sh
# Run under the timing lock. Paths can refer to the standalone copied artifacts.
set -eu
dir=$1
runner=$2
for engine in node bun; do
  for mode in compare lookup compare4 lookup4; do
    for order in forward reverse; do
      set -- "$dir/x64.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" --from-utf8 > "$dir/hub-packedlength-$engine-$mode-$order.jsonl"
    done
  done
done
