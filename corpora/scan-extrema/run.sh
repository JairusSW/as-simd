#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/scan-extrema/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand extrema any; do
      source=index
      mode=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        extrema) mode=1 ;;
        any) mode=any ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_GROUP_SCANS=1 AS_SIMD_SCAN_EXTREMA="$mode" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/scan-extrema/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    done
    node corpora/scan-extrema/check.mjs "$dir"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, (_, i) => 64 + ((i * 13 + (i >>> 5)) & 31)));
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-profile ]; then
  unset AS_SIMD_GROUP_SCANS
  expected=extrema
  if [ "$arch" = arm64 ]; then expected=any; fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SCAN_EXTREMA=auto WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/scan-extrema/index.ts --config none --enable simd \
        --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    cmp "$dir/selected.wasm" "$dir/$expected.wasm"
  done
  exit
fi
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" scan-extrema "$revision" extrema any
