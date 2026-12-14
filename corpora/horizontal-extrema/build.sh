#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
root=build/horizontal-extrema
if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then root="$root-indexed"; fi
action=${2:-build}
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  if [ "$action" = verify-default ]; then
    test "$arch" = arm64
    reference=four
    if [ "$engine" = wago ] && [ "${AS_SIMD_EXTREMA_INDEXED:-0}" != 1 ]; then reference=two; fi
    set --
    if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then set -- --use INDEXED=1; fi
    env -u AS_SIMD_HORIZONTAL_EXTREMA AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/horizontal-extrema/index.ts --config none --enable simd -O3 --exportRuntime \
        --use HAND=0 "$@" --transform ./transform -o "$out/default.wasm"
    cmp "$out/$reference.wasm" "$out/default.wasm"
    continue
  fi
  for mode in plain control hand one two four; do
    set -- --transform ./transform
    enabled=0
    hand=0
    case "$mode" in
      plain) set -- ;;
      hand) set --; hand=1 ;;
      one) enabled=1 ;;
      two) enabled=2 ;;
      four) enabled=4 ;;
    esac
    if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then set -- "$@" --use INDEXED=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_HORIZONTAL_EXTREMA="$enabled" \
      node_modules/.bin/asc corpora/horizontal-extrema/index.ts --config none --enable simd -O3 --exportRuntime \
      --use "HAND=$hand" "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
  done
  set -- "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/one.wasm" "$out/two.wasm" "$out/four.wasm"
  node corpora/horizontal-extrema/check.mjs "$@"
  node corpora/byte-windows/check-native.mjs "$@"
done
