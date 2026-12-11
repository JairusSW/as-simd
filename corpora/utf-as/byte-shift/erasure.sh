#!/bin/sh
set -eu
arch=${1:?pass arm64 or x64}
action=${2:?pass build or measure}
out=build/utf-nibbles
if [ "$action" = build ]; then
  mkdir -p "$out"
  for hint in v8 jsc; do
    for form in arithmetic lookup; do
      for profile in control narrow; do
        set -- --use AS_SIMD_GF256=1
        if [ "$form" = lookup ]; then set -- "$@" --use AS_SIMD_HAND_NIBBLES=1; fi
        flag=0
        if [ "$profile" = narrow ]; then flag=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$hint" AS_SIMD_NIBBLE_TABLES=0 \
          AS_SIMD_MIXED_LANES=0 AS_SIMD_BYTE_LANE_SHIFTS="$flag" \
          node_modules/.bin/asc corpora/erasure/index.ts --config none --enable simd -O3 \
          --transform ./transform "$@" -o "$out/$arch-$hint-erasure-$form-$profile.wasm"
      done
      node corpora/erasure/check.mjs --bytes "$out/$arch-$hint-erasure-$form-control.wasm" \
        "$out/$arch-$hint-erasure-$form-narrow.wasm"
    done
  done
elif [ "$action" = measure ]; then
  input=${3:?pass the Twitter payload}
  mkdir -p "$out/results"
  for engine in node bun; do
    hint=v8
    if [ "$engine" = bun ]; then hint=jsc; fi
    for form in arithmetic lookup; do
      for order in forward reverse; do
        set -- "$out/$arch-$hint-erasure-$form-control.wasm" "$out/$arch-$hint-erasure-$form-narrow.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$input" 65536 134217728 2 \
          > "$out/results/$arch-erasure-$form-$engine-$order.jsonl"
      done
    done
  done
else
  exit 2
fi
