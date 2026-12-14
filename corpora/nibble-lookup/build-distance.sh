#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
for engine in ${AS_SIMD_NIBBLE_ENGINES:-v8 jsc wago}; do
  out="${AS_SIMD_DISTANCE_MODULES:-build/byte-distance}/$arch/$engine"
  mkdir -p "$out"
  compile() {
    node_modules/.bin/asc corpora/nibble-lookup/native.ts --config none -O3 --exportRuntime "$@"
  }
  compile --enable simd -o "$out/plain.wasm"
  export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
  AS_SIMD_OPTIMIZE=0 compile --disable simd --transform ./transform -o "$out/polyfill.wasm"
  AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_NIBBLE_POPCOUNT=0 \
    compile --disable simd --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
  AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_NIBBLE_POPCOUNT=1 \
    compile --disable simd --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
  compile --disable simd --transform ./transform --use AS_SIMD_HAND_POPCOUNT=1 \
    -o "$out/direct.wasm" -t "$out/direct.wat"
  for profile in polyfill control auto direct; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
  done
  awk '/^ \(func .*\/byteDistance \(param /{ selected=1; next } /^ \(func /{ selected=0 }
       selected && /i64.sub/ { packed=1 }
       selected && /call .*(__new|swizzle)/ { fallback=1 }
       END { exit !(packed && !fallback) }' "$out/auto.wat"
  awk '/^ \(func .*\/byteDistance \(param /{ selected=1; next } /^ \(func /{ selected=0 }
       selected && /i64.sub/ { packed=1 }
       selected && /global\.(get|set).*__as_simd_.*_hi|call .*(__new|popcnt)/ { fallback=1 }
       END { exit !(packed && !fallback) }' "$out/direct.wat"
  node corpora/nibble-lookup/check.mjs "$out/plain.wasm" "$out/polyfill.wasm" "$out/control.wasm" \
    "$out/auto.wasm" "$out/direct.wasm"
done
