#!/bin/sh
set -eu
modules=$1
input=$2
host=$3
out=$4
round_bytes=${5:-16777216}
mkdir -p "$out"
for suite in word-helpers word-helpers-packed; do
  for order in forward reverse; do
    for baseline in swar-0 plain hand; do
      set -- "$modules/$suite/$baseline.wasm" "$modules/$suite/swar-1.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      for engine in node bun; do
        "$engine" corpora/applications/run.mjs "$@" "$input" 65536 "$round_bytes" \
          > "$out/$host-$suite-$baseline-$engine-$order.jsonl"
      done
    done
  done
done
