#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile, measure or measure-layout}
arch=${2:?arm64 or x64}
out=build/scan-extrema/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand extrema any legacy guarded; do
      source=index
      mode=0
      layout=original
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        extrema) mode=1 ;;
        any) mode=any ;;
        legacy|guarded)
          mode=1
          if [ "$arch" = arm64 ]; then mode=any; fi
          if [ "$profile" = guarded ]; then layout=guarded; fi
          ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_GROUP_SCANS=1 AS_SIMD_SCAN_EXTREMA="$mode" \
        AS_SIMD_SCAN_EXTREMA_LAYOUT="$layout" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/scan-extrema/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    done
    node corpora/scan-extrema/check.mjs "$dir" "$arch"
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
  unset AS_SIMD_GROUP_SCANS AS_SIMD_SCAN_EXTREMA_LAYOUT
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=legacy
    export AS_SIMD_SCAN_EXTREMA=auto
    if [ "$engine" = wago ]; then
      expected=guarded
      unset AS_SIMD_SCAN_EXTREMA
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/scan-extrema/index.ts --config none --enable simd \
        --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    cmp "$dir/selected.wasm" "$dir/$expected.wasm"
  done
  exit
fi
if [ "$action" = measure-layout ]; then
  AS_SIMD_PAIRED_BASELINES='plain legacy hand' sh corpora/measure-paired-streams.sh "$out" scan-extrema-layout "$revision" guarded
  for engine in v8 jsc; do
    runtime=node
    if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
    for baseline in plain legacy; do
      "$runtime" corpora/scan-extrema/probe.mjs "$out/$engine" guarded "$baseline" \
        > "$out/results/probe-$engine-$baseline-guarded.jsonl"
    done
  done
  for length in 16 64 256; do
    for order in forward reverse; do
      AS_SIMD_BUFFER_PHASE=0 AS_SIMD_STREAM_SWEEP_BYTES="$length" \
        "$out/runner/wago" "$out/wago" "$out/input.bin" "$order" "$revision" scan-extrema-layout \
        > "$out/results/short-wago-$length-$order.jsonl"
    done
  done
  exit
fi
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" scan-extrema "$revision" extrema any
