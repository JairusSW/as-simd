#!/bin/sh
set -eu
payload=$1; dir=$2; host=$3
engines="node bun"; series=cursorstand; candidate=cursor; bases="current-portable hand"
if [ "${4:-}" = jsc ]; then engines=bun; series=jscstand; candidate=jsc-streams; bases="cursor hand current-portable"; fi
for engine in $engines; do
  for baseline in $bases; do
    for order in forward reverse; do
      set -- "$baseline" "$candidate"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/compact-backedge/individual.mjs run "$@" "$payload" > "$dir/$host-$series-$engine-$baseline-$order.jsonl"
    done
  done
done
