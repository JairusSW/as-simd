#!/bin/sh
set -eu
input=$1
out=$2
suite=${3:-widths}
runtime=node
tiers="default turbofan"
module_default=build/v8-streams
if [ "$suite" = binary-cursor ]; then module_default=build/v8-streams-binary-cursor; fi
if [ "$suite" = jsc ]; then
  runtime=bun
  tiers=default
  module_default=build/jsc-streams
fi
modules=${4:-$module_default}
mkdir -p "$out"
case "$suite" in
  widths|hand|jsc) sizes="65536 1048576" ;;
  binary-cursor) sizes="65536 262144 1048576" ;;
  adaptive) sizes="65536 131072 262144 524288 1048576" ;;
  *) exit 2 ;;
esac
for tier in $tiers; do
  if [ "$suite" = jsc ]; then
    comparisons="hand:default default:compact default:pairs2 default:groups8 default:inline-constants default:group-count default:end-cursor"
  elif [ "$suite" = binary-cursor ]; then
    comparisons="default:cursor plain:cursor hand:cursor"
  elif [ "$suite" = hand ]; then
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
        "$runtime" "$@" "$input" "$size" 33554432 > "$out/$tier-$size-$order-${pair%:*}-${pair#*:}.jsonl"
      done
    done
  done
done
