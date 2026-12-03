#!/bin/sh
set -eu
dir=$1; apps=$2; payload=$3; host=$4
series=hsum; candidate=on; bases="off plain hand direct"
if [ "${5:-}" = schedule ]; then series=hsumgroup; candidate=auto; bases="plain on direct hand"; fi
if [ "${5:-}" = lanes ]; then series=hsumlanes; candidate=lanes-auto; bases="lanes-plain lanes-hand lanes-direct"; fi
if [ "${5:-}" = association ]; then series=hsumassoc; candidate=assoc-auto; bases="assoc-plain assoc-off"; fi
if [ "${5:-}" = bitwise ]; then series=hsumbits; candidate=bits-auto; bases="bits-plain bits-off bits-hand bits-direct"; fi
if [ "${5:-}" = narrow ]; then series=hsumnarrow; candidate=narrow-auto; bases="narrow-plain narrow-hand narrow-direct"; fi
if [ "${5:-}" = entry ]; then series=hsumentry; candidate=narrow-count; bases="narrow-plain narrow-auto narrow-hand narrow-direct"; fi
for engine in node bun; do
  for base in $bases; do
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$apps" "$@" "$payload" 65536 33554432 > "$dir/$host-$series-$engine-$base-$order.jsonl"
    done
  done
done
