#!/bin/sh
set -eu
dir=$1
input=$2
out=$3
length=${4:-65536}
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for profile in plain hand groups end4 factor8 end8 factor16; do
    for engine in $engines; do
      set -- "$dir/x64.wasm" "$dir/$profile.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$input" "$length" 33554432 \
        > "$out/hub-stream-cursors-$profile-$engine-$order-$length.jsonl"
    done
  done
done
