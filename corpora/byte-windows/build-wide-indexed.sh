#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

asc=node_modules/.bin/asc
fixture=corpora/byte-windows/wide-indexed.ts
out=${AS_SIMD_WIDE_DIR:-build/wide-indexed-windows}
mkdir -p "$out"
"$asc" "$fixture" --config none --enable simd -O3 --exportRuntime -o "$out/plain.wasm"
"$asc" corpora/byte-windows/wide.ts --config none --enable simd -O3 --exportRuntime --use HAND=1 -o "$out/hand.wasm"
for engine in v8 jsc wago; do
  dir="$out/arm64-$engine"
  mkdir -p "$dir"
  cp "$out/plain.wasm" "$out/hand.wasm" "$dir/"
  for profile in current:0 auto:1; do
    name=${profile%:*}
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_INDEXED_WINDOWS="${profile#*:}" \
      "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --transform ./transform \
      -o "$dir/$name.wasm" -t "$dir/$name.wat"
  done
  test "$(rg -c 'loop \$[^ ]+-as-simd-native-windows$' "$dir/auto.wat")" -eq 3
  if rg -q 'loop \$[^ ]+-as-simd-native-windows$' "$dir/current.wat"; then exit 1; fi
  (
    unset AS_SIMD_NATIVE_INDEXED_WINDOWS AS_SIMD_NATIVE_INDEXED_STREAMS AS_SIMD_NATIVE_WINDOWS
    AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
      "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --transform ./transform -o "$dir/default.wasm"
  )
  cmp "$dir/auto.wasm" "$dir/default.wasm"
  node corpora/byte-windows/check-native.mjs --wide --large \
    "$dir/plain.wasm" "$dir/hand.wasm" "$dir/current.wasm" "$dir/auto.wasm"
done
