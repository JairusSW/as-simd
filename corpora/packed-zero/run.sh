#!/bin/sh
set -eu
arch=${1:?pass arm64 or x64}
action=${2:?pass build or measure}
out=build/boolean-zero
mkdir -p "$out"
if [ "$action" = build ]; then
  for profile in 0 1; do
    AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO="$profile" \
      node_modules/.bin/asc corpora/packed-zero/index.ts --config none \
      --disable simd -O3 --transform ./transform -o "$out/$arch-$profile.wasm"
  done
  (
    unset AS_SIMD_SWAR_BOOLEAN_ZERO
    AS_SIMD_TARGET="$arch" node_modules/.bin/asc corpora/packed-zero/index.ts \
      --config none --disable simd -O3 --transform ./transform -o "$out/$arch-default.wasm"
  )
  cmp "$out/$arch-default.wasm" "$out/$arch-1.wasm"
elif [ "$action" = measure ]; then
  payload=${3:?pass the Twitter payload}
  mkdir -p "$out/results"
  for engine in node bun; do
    for order in forward reverse; do
      set -- "$out/$arch-0.wasm" "$out/$arch-1.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$engine" corpora/applications/run.mjs "$@" "$payload" 65536 33554432 \
        > "$out/results/$arch-$engine-$order.jsonl"
    done
  done
else
  exit 2
fi
