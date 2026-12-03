#!/bin/sh
set -eu
payload=$1; dir=$2; host=$3
for engine in node bun; do
  for baseline in current-portable hand; do
    for order in forward reverse; do
      set -- "$baseline" cursor
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/compact-backedge/individual.mjs run "$@" "$payload" > "$dir/$host-cursorstand-$engine-$baseline-$order.jsonl"
    done
  done
done
