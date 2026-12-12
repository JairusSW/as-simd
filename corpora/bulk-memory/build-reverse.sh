#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
for engine in v8 jsc wago; do
  out="build/reverse-bulk/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control hand auto; do
    hand=0; reverse=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) hand=1; set -- ;;
      auto) reverse=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_REVERSE_BULK="$reverse" \
      node_modules/.bin/asc corpora/bulk-memory/reverse.ts --config none --enable simd -O3 --use "HAND=$hand" \
      --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  test "$(rg -c 'memory\.copy' "$out/auto.wat")" -eq 3
  controlFills=$(rg -c 'memory\.fill' "$out/control.wat")
  test "$(rg -c 'memory\.fill' "$out/auto.wat")" -eq "$((controlFills + 1))"
  if [ "$arch" = arm64 ]; then
    (
      unset AS_SIMD_REVERSE_BULK
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/bulk-memory/reverse.ts --config none --enable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/default.wasm" "$out/auto.wasm"
  fi
  node corpora/bulk-memory/check-reverse.mjs "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/auto.wasm"
done
