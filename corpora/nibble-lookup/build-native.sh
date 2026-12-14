#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=${AS_SIMD_NIBBLE_MODULES:-build/native-nibble-lookup}/$arch
for engine in ${AS_SIMD_NIBBLE_ENGINES:-v8 jsc wago}; do
  dir="$root/$engine"
  mkdir -p "$dir"
  compile() {
    node_modules/.bin/asc corpora/nibble-lookup/native.ts --config none -O3 --exportRuntime --enable simd "$@"
  }
  compile -o "$dir/plain.wasm"
  compile --use AS_SIMD_HAND_POPCOUNT=1 -o "$dir/hand.wasm"
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    AS_SIMD_NATIVE_NIBBLE_LOOKUP=0 compile --transform ./transform -o "$dir/control.wasm"
    AS_SIMD_NATIVE_NIBBLE_LOOKUP= compile --transform ./transform -o "$dir/auto.wasm" -t "$dir/auto.wat"
    AS_SIMD_NATIVE_NIBBLE_LOOKUP=all compile --transform ./transform -o "$dir/arithmetic.wasm" -t "$dir/arithmetic.wat"
  )
  for profile in plain hand control auto arithmetic; do
    wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
  done
  awk '/^ \(func .*\/byteDistance \(param /{ selected=1; next } /^ \(func /{ selected=0 }
       selected && /i8x16.popcnt/ { popcnt=1 }
       selected && /i8x16.swizzle/ { swizzle=1 }
       END { exit !(popcnt && !swizzle) }' "$dir/auto.wat"
  node corpora/nibble-lookup/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/auto.wasm" "$dir/arithmetic.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/auto.wasm" "$dir/arithmetic.wasm"
done
