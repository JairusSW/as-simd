#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-x64}
dir="build/corpora/wrapping-narrow/$arch"
mkdir -p "$dir"
for mode in plain control auto hand hand-auto; do
  hand=0
  rewrite=0
  case "$mode" in
    plain) set --;;
    control) set -- --transform ./transform;;
    auto) rewrite=1; set -- --transform ./transform;;
    hand) hand=1; set --;;
    hand-auto) hand=1; set -- --transform ./transform;;
  esac
  AS_SIMD_TARGET=$arch AS_SIMD_WRAPPING_NARROW=$rewrite \
    node_modules/.bin/asc corpora/wrapping-narrow/index.ts --config none -O3 \
    --enable simd --exportRuntime --use HAND=$hand "$@" -o "$dir/$mode.wasm"
done
set -- "$dir/plain.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/hand.wasm" "$dir/hand-auto.wasm"
node corpora/check.mjs "$@"
node corpora/wrapping-narrow/check.mjs "$@"
