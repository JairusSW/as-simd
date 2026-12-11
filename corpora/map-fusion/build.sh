#!/bin/sh
set -eu
profile=$1
target=${profile%-*}
engine=${profile#*-}
dir="build/map-fusion/$profile"
asc=node_modules/.bin/asc
mkdir -p "$dir"
for mode in plain hand control auto; do
  hand=0
  unset AS_SIMD_MAP_FUSION
  set -- --transform ./transform
  case "$mode" in
    plain) set --;;
    hand) set --; hand=1;;
    control) export AS_SIMD_MAP_FUSION=0;;
  esac
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/map-fusion/index.ts --config none --enable simd -O3 --use HANDWRITTEN="$hand" \
      --exportRuntime "$@" -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
done
test "$(rg -c 'loop \$[^ ]+-as-simd-fused-map$' "$dir/auto.wat")" -eq 3
"$asc" corpora/map-fusion/hand4.ts --config none --enable simd -O3 --use HANDWRITTEN=0 \
  --exportRuntime -o "$dir/hand4.wasm"
for mode in control auto; do
  unset AS_SIMD_MAP_FUSION
  if [ "$mode" = control ]; then export AS_SIMD_MAP_FUSION=0; fi
  AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/map-fusion/live.ts --config none --enable simd -O3 --transform ./transform \
      -o "$dir/live-$mode.wasm" -t "$dir/live-$mode.wat"
done
rg -q 'loop \$[^ ]+-as-simd-fused-map$' "$dir/live-auto.wat"
node corpora/byte-windows/check-native.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/hand4.wasm" \
  "$dir/control.wasm" "$dir/auto.wasm"
node corpora/byte-windows/check-native.mjs "$dir/live-control.wasm" "$dir/live-auto.wasm"
