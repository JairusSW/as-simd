#!/bin/sh
set -eu
arch=$1
dir=$2
payload=$3
out=$4
length=${5:-65536}
roundBytes=${6:-16777216}
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for base in plain control hand hand-auto; do
    for engine in $engines; do
      set -- "$dir/$base.wasm" "$dir/auto.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" "$roundBytes" \
        > "$out/wrapping-narrow-$arch-$base-$engine-$order-$length.jsonl"
    done
  done
done
