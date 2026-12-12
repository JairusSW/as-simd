#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/three-channel}
src=corpora/map-fanout/three-channel-fingerprint.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/plain.wasm"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=1 -o "$out/hand.wasm"
check_vector_seed() {
  awk '
    /loop \$.*as-simd-outputs-group/ { group = 1 }
    /loop \$.*as-simd-outputs-tail/ { group = 0 }
    group && $1 == "v128.load" { loads++ }
    group && $1 == "i64.load" { duplicate++ }
    group && $1 == "i64x2.sub" { seeds++ }
    group && $1 == "i64x2.extract_lane" { extracts++ }
    group && $1 == "i64.mul" { gp++ }
    group && $1 == "f32x4.mul" { fp++ }
    END { exit loads != 12 || duplicate || seeds != 4 || extracts != 8 || gp < 16 || fp < 4 }
  ' "$1" || { echo "Expected a shared vector seed and GP hash chains in $1" >&2; return 1; }
}
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  export AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}"
  (
    unset AS_SIMD_MAP_OUTPUTS AS_SIMD_MAP_WORD_PIPELINE
    if [ "$AS_SIMD_TARGET" = x64 ]; then export AS_SIMD_MAP_WORD_PIPELINE=0; fi
    "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$dir/default.wasm" --textFile "$dir/default.wat"
  )
  for entry in control:0 index:words-pipeline-index vector:words-pipeline-vector; do
    AS_SIMD_MAP_FORWARD=0 AS_SIMD_MAP_FORWARD_REDUCE=0 AS_SIMD_MAP_OUTPUTS="${entry#*:}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$dir/${entry%:*}.wasm" --textFile "$dir/${entry%:*}.wat"
  done
  ln -sf ../plain.wasm "$dir/plain.wasm"
  ln -sf ../hand.wasm "$dir/hand.wasm"
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" \
    "$dir/default.wasm" "$dir/index.wasm" "$dir/vector.wasm"
  check_vector_seed "$dir/vector.wat"
  if [ "$AS_SIMD_TARGET" = arm64 ]; then check_vector_seed "$dir/default.wat"; fi
  if [ "$AS_SIMD_TARGET" = x64 ]; then
    (
      unset AS_SIMD_MAP_OUTPUTS AS_SIMD_MAP_WORD_PIPELINE
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
        -o "$dir/auto.wasm"
    )
    case "$AS_SIMD_ENGINE" in
      v8) cmp "$dir/auto.wasm" "$dir/vector.wasm" ;;
      jsc) cmp "$dir/auto.wasm" "$dir/default.wasm" ;;
      wago) cmp "$dir/auto.wasm" "$dir/index.wasm" ;;
    esac
  fi
done
