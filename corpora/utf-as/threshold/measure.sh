#!/bin/sh
set -eu
dir=$1
payloads=$2
host=$3
out=$4
mkdir -p "$out"
for set in payloads text; do
  if [ "$set" = payloads ]; then
    export UTF_BENCH_PAYLOADS="$payloads"
  else
    unset UTF_BENCH_PAYLOADS
  fi
  for order in forward reverse; do
    if [ "$order" = forward ]; then engines="node bun"; else engines="bun node"; fi
    for mode in share sign both; do
      for baseline in 0 plain hand-auto; do
        if [ "$mode" != share ] && [ "$baseline" = hand-auto ]; then continue; fi
        for engine in $engines; do
          args="$dir/$baseline.wasm"
          next="$dir/$mode.wasm"
          if [ "$order" = forward ]; then set -- "$args" "$next"; else set -- "$next" "$args"; fi
          UTF_BENCH_DECODE_ONLY=1 "$engine" corpora/utf-as/run.mjs "$@" \
            > "$out/$host-utf-threshold-$set-$baseline-$mode-$engine-$order.jsonl"
        done
      done
    done
  done
done
