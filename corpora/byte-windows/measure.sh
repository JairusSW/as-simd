#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

target=$1
host=$2
input=$3
dir="build/corpora/byte-windows/$target"
out=${4:-$dir/results}
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for variant in native extrema direct window hand; do
    for engine in $engines; do
      set -- "$dir/control.wasm" "$dir/$variant.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$input" 65536 16777216 \
        > "$out/$host-byte-windows-$variant-$engine-$order.jsonl"
    done
  done
done
