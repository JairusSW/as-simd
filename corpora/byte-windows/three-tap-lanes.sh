#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

mode=${1:?build or measure}
arch=${2:?arm64 or x64}
out=${AS_SIMD_LANE_WINDOWS_DIR:-build/three-tap-lanes/$arch}
source=corpora/byte-windows/live-pairs.ts
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
round=4194304

if [ "$mode" = build ]; then
  mkdir -p "$out"
  asc=node_modules/.bin/asc
  "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for schedule in current pairs4 roll-lanes-stream4-index; do
      (
        unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS
        if [ "$schedule" != current ]; then
          export AS_SIMD_NATIVE_WINDOWS="$schedule" AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$source" \
          --config none --enable simd -O3 --exportRuntime --transform ./transform \
          -o "$dir/$schedule.wasm" -t "$dir/$schedule.wat"
      )
    done
    # Byte, signed halfword, and unsigned word loops must all acquire a window body.
    test "$(rg -c 'loop .*as-simd-native-windows' "$dir/roll-lanes-stream4-index.wat")" -eq 3
    node corpora/byte-windows/check-native.mjs "$out/plain.wasm" "$dir/current.wasm" \
      "$dir/pairs4.wasm" "$dir/roll-lanes-stream4-index.wasm"
    plain=$(cd "$out" && pwd)/plain.wasm
    ln -sf "$plain" "$dir/plain.wasm"
  done
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/byte-windows/wago.go "$revision"
  exit
fi

test "$mode" = measure
input=${3:?input file}
mkdir -p "$out/results"
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      program=node
      if [ "$engine" = jsc ]; then program=${AS_SIMD_BUN:-bun}; fi
      for control in plain current pairs4; do
        set -- "$out/$engine/$control.wasm" "$out/$engine/roll-lanes-stream4-index.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$program" corpora/applications/run.mjs "$@" "$input" "$size" "$round" \
          > "$out/results/$engine-$control-$order-$size.jsonl"
      done
    done
    AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round" AS_SIMD_WINDOW_SUITE=three-tap-lanes \
      "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" plain current pairs4 roll-lanes-stream4-index \
      > "$out/results/wago-$order-$size.jsonl"
  done
done
