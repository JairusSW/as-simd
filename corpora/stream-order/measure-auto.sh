#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
payload=$2
modules=build/corpora/stream-order
out=${3:-$modules/results}
length=${4:-65536}
roundBytes=${5:-33554432}
schedules=${6:-"4 8"}
mkdir -p "$out"
for order in forward reverse; do
  for schedule in $schedules; do
    engines="node bun"
    if [ "$order" = reverse ] && [ "$schedule" != i16-pair ]; then engines="bun node"; fi
    suffix=
    if [ "$length" != 65536 ] || [ "$schedule" = i16-pair ]; then suffix="-$length"; fi
    for engine in $engines; do
      if [ "$engine" = bun ]; then tag=jsc; else tag=v8; fi
      set -- "$modules/$arch-$tag-0.wasm" "$modules/$arch-$tag-$schedule.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" "$roundBytes" \
        > "$out/grouped-stores-$arch-$schedule-$engine-$order$suffix.jsonl"
    done
  done
done
