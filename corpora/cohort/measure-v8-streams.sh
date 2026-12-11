#!/bin/sh
set -eu
input=$1
out=$2
suite=${3:-widths}
modules=${4:-build/v8-streams}
mkdir -p "$out"
case "$suite" in
  widths|hand) sizes="65536 1048576" ;;
  adaptive) sizes="65536 131072 262144 524288 1048576" ;;
  *) exit 2 ;;
esac
for tier in default turbofan; do
  if [ "$suite" = hand ]; then
    [ "$tier" = default ] || continue
    comparisons="hand:adaptive"
  elif [ "$suite" = adaptive ]; then
    comparisons="plain:adaptive control:adaptive"
  elif [ "$tier" = default ]; then
    comparisons="plain:control hand:control control:compact control:pairs2 control:no-short-pairs"
  else
    comparisons="plain:control control:compact control:no-short-pairs"
  fi
  for size in $sizes; do
    for order in forward reverse; do
      for pair in $comparisons; do
        before="$modules/${pair%:*}.wasm"
        after="$modules/${pair#*:}.wasm"
        if [ "$order" = forward ]; then set -- "$before" "$after"; else set -- "$after" "$before"; fi
        if [ "$tier" = turbofan ]; then set -- --no-liftoff corpora/applications/run.mjs "$@";
        else set -- corpora/applications/run.mjs "$@"; fi
        node "$@" "$input" "$size" 33554432 > "$out/$tier-$size-$order-${pair%:*}-${pair#*:}.jsonl"
      done
    done
  done
done
