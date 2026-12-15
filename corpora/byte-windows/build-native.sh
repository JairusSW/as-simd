#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
dir=build/window-native
asc=node_modules/.bin/asc
fixture=corpora/byte-windows
mkdir -p "$dir"
node transform/__tests__/native-window-memory.test.mjs
for profile in native current 0 1 2 3 4 roll2 roll4 roll8 reload4 reload8 overlap zero; do
  src="$fixture/index.ts"
  set -- --transform ./transform
  case "$profile" in
    native) set --;;
    0|1|2|3|4) src="$fixture/hand-native.ts"; set -- --use "STRATEGY=$profile";;
  esac
  AS_SIMD_TARGET=x64 AS_SIMD_NATIVE_WINDOWS="$profile" AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=8 \
    "$asc" "$src" --config none --enable simd -O3 --exportRuntime "$@" -o "$dir/$profile.wasm"
done
for target in x64-v8 x64-wago arm64-v8 arm64-jsc arm64-wago; do
  arch=${target%-*}
  hint=${target#*-}
  for profile in control min8 min64 min256; do
    mode=0; limit=8
    case "$profile" in min*) mode=roll4; limit=${profile#min};; esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$hint" AS_SIMD_NATIVE_WINDOWS="$mode" \
      AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS="$limit" "$asc" "$fixture/index.ts" \
      --config none --enable simd -O3 --exportRuntime --transform ./transform -o "$dir/$target-$profile.wasm"
  done
done
for profile in native roll2 roll8 reload8 overlap zero; do
  set --
  if [ "$profile" != native ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET=x64 AS_SIMD_NATIVE_WINDOWS="$profile" "$asc" "$fixture/live-native.ts" \
    --config none --enable simd -O3 "$@" -o "$dir/live-$profile.wasm" -t "$dir/live-$profile.wat"
  if [ "$profile" != native ]; then
    test "$(rg -c 'loop .*as-simd-native-windows' "$dir/live-$profile.wat")" -eq 2
  fi
done
node "$fixture/check-native.mjs" "$dir/native.wasm" "$dir/0.wasm" "$dir/1.wasm" "$dir/2.wasm" "$dir/3.wasm" "$dir/4.wasm" \
  "$dir/roll2.wasm" "$dir/roll4.wasm" "$dir/roll8.wasm" "$dir/reload4.wasm" "$dir/reload8.wasm" \
  "$dir/overlap.wasm" "$dir/zero.wasm"
node "$fixture/check-native.mjs" "$dir/live-native.wasm" "$dir/live-roll2.wasm" \
  "$dir/live-roll8.wasm" "$dir/live-reload8.wasm" "$dir/live-overlap.wasm" "$dir/live-zero.wasm"
