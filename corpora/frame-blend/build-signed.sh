#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
rounding=${AS_SIMD_BLEND_ROUND:-1}
root=${AS_SIMD_BLEND_DIR:-build/frame-blend-signed}
case "$rounding" in 0) check=signed-floor ;; 1) check=signed ;; *) exit 2 ;; esac
for target do
  dir="$root/$target"
  mkdir -p "$dir"
  modes="plain hand shift auto floor"
  if [ "$rounding" = 0 ]; then
    modes="plain hand shift auto"
    case "$target" in arm64-v8|arm64-jsc|arm64-wago) modes="$modes default" ;; esac
  else
    case "$target" in arm64-v8|arm64-jsc|arm64-wago|x64-v8|x64-jsc) modes="$modes default" ;; esac
  fi
  for mode in $modes; do
    set --
    hand=0
    round=$rounding
    case "$mode" in
      hand) hand=1 ;;
      shift) hand=2 ;;
      auto|default) set -- --transform ./transform ;;
      floor) round=0; set -- --transform ./transform ;;
    esac
    (
      if [ "$mode" = default ]; then
        unset AS_SIMD_SIGNED_AVERAGE AS_SIMD_WIDENED_FLOOR_AVERAGE
      else
        export AS_SIMD_SIGNED_AVERAGE=1 AS_SIMD_WIDENED_FLOOR_AVERAGE=$((1 - rounding))
      fi
      AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
        node_modules/.bin/asc corpora/frame-blend/signed.ts --config none --enable simd -O3 --exportRuntime \
        --use "HAND=$hand" --use "ROUND=$round" "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
    )
  done
  case "$modes" in *default) cmp "$dir/auto.wasm" "$dir/default.wasm" ;; esac
  node corpora/frame-blend/check.mjs "$dir" "$check"
done
