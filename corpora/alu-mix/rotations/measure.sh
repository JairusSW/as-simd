#!/bin/sh
set -eu
arch=$1
payload=$2
out=$3
wago=${4:-}
mkdir -p "$out"
for order in forward reverse; do
  for engine in node bun; do
    profile=v8
    if [ "$engine" = bun ]; then profile=jsc; fi
    dir="build/rotate-chains/$arch-$profile"
    comparisons="plain:mixed control:mixed control:gp hand:gp"
    if [ "$arch" = x64 ]; then comparisons="$comparisons plain:auto control:auto hand:auto"; fi
    for comparison in $comparisons; do
      before=${comparison%:*}
      after=${comparison#*:}
      set -- "$dir/$before.wasm" "$dir/$after.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$payload" 65536 16777216 \
        > "$out/$engine-$before-$after-$order.jsonl"
    done
  done
  if [ -n "$wago" ]; then
    "$wago" "build/rotate-chains/$arch-wago" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 rotate-chains \
      > "$out/wago-$order.jsonl"
  fi
done
