#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

asc=node_modules/.bin/asc
fixture=corpora/byte-windows/wide.ts
out=build/wide-windows
mkdir -p "$out"
"$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/plain.wasm"
"$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=1 -o "$out/hand.wasm"
"$asc" corpora/byte-windows/wide-live.ts --config none --enable simd -O3 -o "$out/live-plain.wasm"
(
  unset AS_SIMD_NATIVE_WINDOWS AS_SIMD_TARGET AS_SIMD_ENGINE
  "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
    --textFile "$out/portable.wat" -o "$out/portable.wasm"
)
test "$(rg -c 'loop \$[^ ]+-as-simd-native-windows$' "$out/portable.wat")" -eq 2
node corpora/byte-windows/check-native.mjs --wide "$out/plain.wasm" "$out/portable.wasm"

for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for profile in current:0 tree2:tree2 tree4:tree4 tree-load4:tree-load4; do
    stem=${profile%:*}
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_NATIVE_WINDOWS="${profile#*:}" \
      "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/$stem.wasm" --textFile "$dir/$stem.wat"
    if [ "$stem" != current ]; then
      test "$(rg -c 'loop \$[^ ]+-as-simd-native-windows$' "$dir/$stem.wat")" -eq 3
    fi
  done
  ln -sf ../plain.wasm "$dir/plain.wasm"
  ln -sf ../hand.wasm "$dir/hand.wasm"
  ln -sf ../portable.wasm "$dir/portable.wasm"
  (
    unset AS_SIMD_NATIVE_WINDOWS
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
      "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
        -o "$dir/default.wasm" --textFile "$dir/default.wat"
  )
  expected=3
  if [ "$target" = x64-jsc ]; then expected=2; fi
  test "$(rg -c 'loop \$[^ ]+-as-simd-native-windows$' "$dir/default.wat")" -eq "$expected"
  node corpora/byte-windows/check-native.mjs --wide "$out/plain.wasm" \
    "$dir/hand.wasm" "$dir/current.wasm" "$dir/tree2.wasm" "$dir/tree4.wasm" "$dir/tree-load4.wasm" "$dir/default.wasm"
  AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_NATIVE_WINDOWS=tree4 \
    "$asc" corpora/byte-windows/wide-live.ts --config none --enable simd -O3 --transform ./transform \
    -o "$dir/live.wasm" --textFile "$dir/live.wat"
  rg -q 'loop \$[^ ]+-as-simd-native-windows$' "$dir/live.wat"
  node corpora/byte-windows/check-native.mjs --wide "$out/live-plain.wasm" "$dir/live.wasm"
done
