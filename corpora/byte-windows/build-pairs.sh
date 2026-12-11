#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

asc=node_modules/.bin/asc
fixture=corpora/byte-windows
out=build/window-pairs
mkdir -p "$out"
"$asc" "$fixture/index.ts" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
"$asc" "$fixture/live-pairs.ts" --config none --enable simd -O3 -o "$out/live-plain.wasm"
for hand in 5 6 7; do
  "$asc" "$fixture/hand-pairs.ts" --config none --enable simd -O3 --exportRuntime \
    --use "STRATEGY=$hand" -o "$out/hand$hand.wasm"
done
node "$fixture/check-native.mjs" "$out/plain.wasm" "$out/hand5.wasm" "$out/hand6.wasm" "$out/hand7.wasm"

for target in "$@"; do
  arch=${target%-*}
  engine=${target#*-}
  dir="$out/$target"
  mkdir -p "$dir"
  profiles="current roll4 pairs4 pairs8 pairs-overlap"
  if [ "$target" = arm64-jsc ]; then profiles="$profiles adaptive"; fi
  for profile in $profiles; do
    unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS
    if [ "$profile" = current ]; then
      if [ "$target" = arm64-jsc ]; then
        export AS_SIMD_NATIVE_WINDOWS=roll4 AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64
      fi
    else
      export AS_SIMD_NATIVE_WINDOWS="$profile"
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$fixture/index.ts" --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/$profile.wasm"
  done
  ln -sf ../plain.wasm "$dir/plain.wasm"
  for hand in 5 6 7; do ln -sf "../hand$hand.wasm" "$dir/hand$hand.wasm"; done
  node "$fixture/check-native.mjs" "$out/plain.wasm" "$dir/current.wasm" "$dir/roll4.wasm" \
    "$dir/pairs4.wasm" "$dir/pairs8.wasm" "$dir/pairs-overlap.wasm"
  if [ "$target" = arm64-jsc ]; then
    unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$fixture/index.ts" --config none --enable simd -O3 --exportRuntime \
        --transform ./transform -o "$dir/default.wasm"
    cmp "$dir/adaptive.wasm" "$dir/default.wasm"
    node "$fixture/check-native.mjs" "$out/plain.wasm" "$dir/adaptive.wasm"
    mkdir -p "$out/cohort"
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 -o "$out/cohort/plain.wasm"
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc AS_SIMD_NATIVE_WINDOWS=roll4 AS_SIMD_NATIVE_WINDOWS_MIN_BLOCKS=64 \
      "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
        --transform ./transform -o "$out/cohort/current.wasm"
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=jsc "$asc" corpora/applications/index.ts --config none \
      --enable simd -O3 --transform ./transform -o "$out/cohort/auto.wasm"
    node corpora/check.mjs "$out/cohort/plain.wasm" "$out/cohort/current.wasm" "$out/cohort/auto.wasm"
    node corpora/stream-order/traps.mjs "$out/cohort/plain.wasm" "$out/cohort/current.wasm" "$out/cohort/auto.wasm"
  fi
  for schedule in pairs4 pairs8 pairs-overlap; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_WINDOWS="$schedule" \
      "$asc" "$fixture/live-pairs.ts" --config none --enable simd -O3 \
        --transform ./transform -o "$dir/live-$schedule.wasm"
    if cmp -s "$dir/$schedule.wasm" "$dir/current.wasm"; then
      echo "$schedule did not change the $target module" >&2
      exit 1
    fi
  done
  node "$fixture/check-native.mjs" "$out/live-plain.wasm" "$dir/live-pairs4.wasm" \
    "$dir/live-pairs8.wasm" "$dir/live-pairs-overlap.wasm"
done
