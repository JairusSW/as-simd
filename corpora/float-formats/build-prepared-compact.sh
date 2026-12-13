#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
suite=${1:-prepared-compact}
case "$suite" in prepared-compact|prepared-grouped) ;; *) exit 2 ;; esac
dir="$out/$suite"
mkdir -p "$dir"
for profile in prior packed; do
  set --
  if [ "$profile" = prior ]; then
    set -- --use AS_SIMD_COMPACT_PREPARED=0
  elif [ "$suite" = prepared-grouped ]; then
    set -- --use AS_SIMD_COMPACT_GROUP_DECODE=1
  fi
  node_modules/.bin/asc corpora/float-formats/bench-prepared-compact.ts \
    --config none --enable simd -O3 --exportRuntime "$@" \
    -o "$dir/$profile.wasm"
done
! cmp -s "$dir/prior.wasm" "$dir/packed.wasm"
node corpora/float-formats/input.mjs "$out/compact-dots-input.bin" mx-decode
