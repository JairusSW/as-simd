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
  if [ "$arch" = arm64 ]; then
    for engine in v8 jsc wago; do
      env -u AS_SIMD_FAST_SIGN_TESTS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_GROUP_SCANS=0 \
        node_modules/.bin/asc corpora/text-masks/scan.ts --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/scan-default-$engine.wasm"
      profile=lazy
      if [ "$engine" = wago ]; then
        profile=control-wago
        for mode in control lazy; do
          AS_SIMD_FAST_SIGN_TESTS="$mode" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_GROUP_SCANS=0 \
            node_modules/.bin/asc corpora/text-masks/scan.ts --config none --enable simd -O3 --exportRuntime \
            --transform ./transform -o "$dir/scan-$mode-wago.wasm"
        done
      fi
      cmp "$dir/scan-$profile.wasm" "$dir/scan-default-$engine.wasm"
    done
  fi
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
