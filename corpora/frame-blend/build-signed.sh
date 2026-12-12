#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
for target do
  dir=build/frame-blend-signed/$target
  mkdir -p "$dir"
  modes="plain hand shift auto floor"
  case "$target" in arm64-v8|arm64-jsc|arm64-wago|x64-v8|x64-jsc) modes="$modes default" ;; esac
  for mode in $modes; do
    set --
    hand=0
    round=1
    case "$mode" in
      hand) hand=1 ;;
      shift) hand=2 ;;
      auto|default) set -- --transform ./transform ;;
      floor) round=0; set -- --transform ./transform ;;
    esac
    (
      if [ "$mode" = default ]; then unset AS_SIMD_SIGNED_AVERAGE; else export AS_SIMD_SIGNED_AVERAGE=1; fi
      AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
        node_modules/.bin/asc corpora/frame-blend/signed.ts --config none --enable simd -O3 --exportRuntime \
        --use "HAND=$hand" --use "ROUND=$round" "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
    )
  done
  case "$target" in arm64-v8|arm64-jsc|arm64-wago|x64-v8|x64-jsc) cmp "$dir/auto.wasm" "$dir/default.wasm" ;; esac
  node corpora/frame-blend/check.mjs "$dir" signed
done
