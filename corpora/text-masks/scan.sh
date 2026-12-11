#!/bin/sh
set -eu
arch=${1:?pass x64 or arm64}
action=${2:?pass build or measure}
dir="build/text-masks/$arch"
if [ "$action" = build ]; then
  mkdir -p "$dir"
  for mode in control lazy hand; do
    source=corpora/text-masks/scan.ts
    if [ "$mode" = hand ]; then source=corpora/json-as/window-scan/index.ts; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_GROUP_SCANS=0 AS_SIMD_FAST_SIGN_TESTS="$mode" \
      node_modules/.bin/asc "$source" --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$dir/scan-$mode.wasm"
  done
elif [ "$action" = measure ]; then
  out="$dir/results"
  mkdir -p "$out"
  for mode in lazy hand; do
    for engine in node bun; do
      for order in forward reverse; do
        set -- "$dir/scan-control.wasm" "$dir/scan-$mode.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/json-as/window-scan/run.mjs "$@" \
          > "$out/scan-$mode-$engine-$order.jsonl"
      done
    done
  done
else
  exit 2
fi
