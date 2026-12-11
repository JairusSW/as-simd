#!/bin/sh
set -eu

arch=$1
payloads=$2
runner=${3:-}
out=build/utf-native-dirty
mkdir -p "$out/presets"
export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1

for engine in v8 jsc wago; do
  case "$engine" in
    v8) command=node;;
    jsc) command=bun;;
    wago) [ -n "$runner" ] || continue; command=wago;;
  esac
  for order in forward reverse; do
    set -- "$arch-plain" "$arch-current-$engine"
    for schedule in off clean2 clean4 offset4 merged merged2 mergedOffset4; do
      set -- "$@" "$arch-$engine-$schedule"
    done
    if [ "$command" = wago ]; then
      "$runner" "$out" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@"
    else
      "$command" corpora/utf-as/validator/run.mjs "$out" "$payloads" "$order" "$@"
    fi > "$out/presets/$arch-$command-$order.jsonl"
  done
done
