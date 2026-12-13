#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?architecture}
for engine in v8 jsc wago; do
  dir="build/saturating-gain/$arch/$engine"
  mkdir -p "$dir"
  for profile in plain control auto hand hand-auto; do
    hand=0
    fold=1
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      control) fold=0 ;;
      hand) hand=1; set -- ;;
      hand-auto) hand=1 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SATURATING_GAIN="$fold" \
      node_modules/.bin/asc corpora/saturating-mix/gain.ts --config none -O3 --enable simd \
      --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
  done
  if [ "$arch" = arm64 ]; then cmp "$dir/auto.wasm" "$dir/hand-auto.wasm"; fi
  node corpora/saturating-mix/gain-check.mjs "$dir"
  node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand-auto.wasm" "$dir/auto.wasm"
done
