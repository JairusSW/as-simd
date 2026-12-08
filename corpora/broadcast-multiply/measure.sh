#!/bin/sh
set -eu
arch=$1
dir=$2
payload=$3
out=$4
modes=${5:-"native 1 affine residual"}
length=${6:-65536}
suffix=
if [ "$length" != 65536 ]; then suffix="-$length"; fi
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for mode in $modes; do
    for engine in $engines; do
      set -- "$dir/0.wasm" "$dir/$mode.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" 16777216 \
        > "$out/broadcast-multiply-$arch-$mode-$engine-$order$suffix.jsonl"
    done
  done
done
