#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-bitwise-groups}
case "$suite" in
  bitwise-groups) modes="mixed2 mixed4 mixed8 gp4 gp8";;
  native-bitwise) modes="loads2 loads4 loads4r loads8 loads8r";;
  *) exit 2;;
esac
dir="build/$suite/$arch"
asc=node_modules/.bin/asc
compile() {
  source=$1
  shift
  "$asc" "corpora/bitmap/$source.ts" --config none --enable simd -O3 --exportRuntime "$@"
}
for engine in v8 jsc wago; do
  profile="$dir/$engine"
  mkdir -p "$profile"
  compile index -o "$profile/plain.wasm"
  compile hand -o "$profile/hand.wasm"
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    unset AS_SIMD_GROUPED_STORES
    compile index --transform ./transform -o "$profile/control.wasm"
    for mode in $modes; do
      AS_SIMD_GROUPED_STORES="$mode" compile index --transform ./transform \
        -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
      test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$profile/$mode.wat")" -eq 2
    done
    node corpora/check.mjs "$profile"/*.wasm
    node corpora/stream-order/traps.mjs "$profile"/*.wasm
  )
done
