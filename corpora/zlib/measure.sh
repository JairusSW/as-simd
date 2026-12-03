#!/bin/sh
set -eu
dir=$1; runner=$2; input=$3; host=$4
candidate=${5:-auto}
case "$candidate" in
 auto) series=zlib; bases="plain off hand";;
 checksum) candidate=indexed; series=zlibchecksum; bases="indexed-off indexed-hand plain";;
 bulk) series=zlibbulk; bases="auto fused";;
 auto-fused) series=zlibautofused; bases="plain auto fused";;
 fused) series=zlibfused; bases="auto hand";;
 indexed) series=zlibindexed; bases="swar plain auto";;
 swar) series=zlibswar; bases="swar-off swar-hand plain";;
 mixed|pairs) series=zlib$candidate; bases="hand auto";;
 *) exit 2;;
esac
for engine in node bun; do
 for base in $bases; do
  for order in forward reverse; do
   set -- "$dir/app-$base.wasm" "$dir/app-$candidate.wasm"
   if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
   "$engine" "$runner" "$@" "$input" 65536 33554432 2 > "$dir/$host-$series-$engine-$base-$order.jsonl"
  done
 done
done
