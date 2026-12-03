#!/bin/sh
set -eu
dir=$1; apps=$2; utf=$3; payload=$4; host=$5
for engine in node bun; do
  for base in off hand plain utf-off utf-plain; do
    for order in forward reverse; do
      case "$base" in utf-*) candidate=utf-on ;; *) candidate=on ;; esac
      set -- "$dir/$base.wasm" "$dir/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      case "$base" in
        utf-*) "$engine" "$utf" "$@" ;;
        *) "$engine" "$apps" "$@" "$payload" 65536 33554432 ;;
      esac > "$dir/$host-equality-$engine-$base-$order.jsonl"
    done
  done
done
