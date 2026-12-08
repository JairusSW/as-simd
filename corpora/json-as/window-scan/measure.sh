#!/bin/sh
set -eu
dir=$1
host=$2
out=$3
profiles=${4:-"0 plain hand hand-auto"}
mkdir -p "$out"
for order in forward reverse; do
  if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
  for mode in 1 prefix4; do
    for base in $profiles; do
      case "$base:$mode" in hand:1|hand-auto:1) continue;; esac
      for engine in $engines; do
        set -- "$dir/scan-$base.wasm" "$dir/scan-$mode.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/json-as/window-scan/run.mjs "$@" \
          > "$out/$host-json-window-scan-$base-$mode-$engine-$order.jsonl"
      done
    done
  done
done
