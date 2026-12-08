#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
dir=build/window-native/cohort
asc=node_modules/.bin/asc
mkdir -p "$dir/wago"
for profile in plain hand; do
  source=corpora/applications/index.ts
  if [ "$profile" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$dir/$profile.wasm"
done
for target in x64-v8 x64-wago x64-jsc arm64-v8 arm64-jsc; do
  arch=${target%-*}
  hint=${target#*-}
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$hint" AS_SIMD_GROUPED_STORES=0
    unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS
    AS_SIMD_NATIVE_WINDOWS=0 "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
      --exportRuntime --transform ./transform -o "$dir/$target-control.wasm"
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
      --exportRuntime --transform ./transform -o "$dir/$target-auto.wasm"
  )
done
for profile in plain hand; do cp "$dir/$profile.wasm" "$dir/wago/$profile.wasm"; done
for profile in control auto; do cp "$dir/x64-wago-$profile.wasm" "$dir/wago/$profile.wasm"; done
cmp "$dir/x64-jsc-control.wasm" "$dir/x64-jsc-auto.wasm"
node corpora/check.mjs "$dir"/*.wasm
node corpora/stream-order/traps.mjs "$dir"/*.wasm
