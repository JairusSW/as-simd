#!/bin/sh
set -eu

arch=$1
payloads=$2
runner=$3
suite=${4:-nibbles}
out=build/utf-nibble-sharing
receipts="$out/results/$arch"
mkdir -p "$receipts"
export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1

for spec in v8:node jsc:bun wago:wago; do
  engine=${spec%:*}
  command=${spec#*:}
  set -- "$arch-plain" "$arch-$engine-current" "$arch-$engine-shared-nibbles" "$arch-$engine-shared-lookup"
  if [ "$suite" = nibble-parity ]; then
    set -- "$@" "$arch-$engine-handwritten-nibbles" "$arch-$engine-handwritten-lookup"
  fi
  for order in forward reverse; do
    if [ "$command" = wago ]; then
      "$runner" "$out" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@"
    else
      "$command" corpora/utf-as/validator/run.mjs "$out" "$payloads" "$order" "$@"
    fi > "$receipts/$arch-$command-$order.jsonl"
  done
done
