#!/bin/sh
# Run under the timing lock.
set -eu
dir=$1; runner=$2; payload=$3; host=$4
case ${5:-swar} in
  swar) series=permsize; base=swar; candidate=wide4 ;;
  tail) series=permtail; base=wide4; candidate=last ;;
  *) exit 2 ;;
esac
for engine in node bun; do
  for size in 16 32 64 256 1024 65536; do
    bytes=8388608
    if [ "$size" -ge 1024 ]; then bytes=67108864; fi
    for order in forward reverse; do
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" "$runner" "$@" "$payload" "$size" "$bytes" > "$dir/$host-$series-$engine-$size-$order.jsonl"
    done
  done
done
