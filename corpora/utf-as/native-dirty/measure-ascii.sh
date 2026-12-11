#!/bin/sh
set -eu
arch=$1
payloads=$2
runner=${3:-}
engines=${4:-"v8 jsc wago"}
out=build/utf-native-ascii
mkdir -p "$out/results"
export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1
for engine in $engines; do
  case "$engine" in
    v8) command=node ;;
    jsc) command=bun ;;
    wago) [ -n "$runner" ] || continue; command=wago ;;
    *) exit 2 ;;
  esac
  set -- "$arch-plain"
  for schedule in current offset4 adjacent2 adjacent4 adaptive4; do
    set -- "$@" "$arch-$engine-$schedule"
  done
  for order in forward reverse; do
    if [ "$command" = wago ]; then
      "$runner" "$out" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@"
    else
      "$command" corpora/utf-as/validator/run.mjs "$out" "$payloads" "$order" "$@"
    fi > "$out/results/$arch-$command-$order.jsonl"
  done
done
