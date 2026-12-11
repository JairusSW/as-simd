#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-bitwise-groups}
case "$suite" in
  bitwise-groups) modes="mixed2 mixed4 mixed8 gp4 gp8";;
  native-bitwise) modes="loads2 loads4 loads4r loads8 loads8r";;
  bitwise-preset) modes="auto"; test "$arch" = x64;;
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
    unset AS_SIMD_GROUPED_STORES AS_SIMD_BITWISE_LOADS
    compile index --transform ./transform -o "$profile/control.wasm"
    for mode in $modes; do
      if [ "$mode" = auto ]; then
        AS_SIMD_BITWISE_LOADS=1 compile index --transform ./transform \
          -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
        if [ "$engine" = v8 ]; then
          cmp "$profile/control.wasm" "$profile/auto.wasm"
        else
          test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-bitwise-loads$' "$profile/auto.wat")" -eq 1
        fi
      else
        AS_SIMD_GROUPED_STORES="$mode" compile index --transform ./transform \
          -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
        test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$profile/$mode.wat")" -eq 2
      fi
    done
    node corpora/check.mjs "$profile"/*.wasm
    if [ "$suite" = bitwise-preset ]; then
      node corpora/stream-order/traps.mjs --large-groups "$profile"/*.wasm
    else
      node corpora/stream-order/traps.mjs "$profile"/*.wasm
    fi
  )
done

if [ "$suite" = bitwise-preset ]; then
  mkdir -p "$dir/cohort"
  for engine in jsc wago; do
    for enable in 0 1; do
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_BITWISE_LOADS="$enable" \
        "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
          --transform ./transform -o "$dir/cohort/$engine-$enable.wasm"
    done
    node corpora/check.mjs "$dir/cohort/$engine-0.wasm" "$dir/cohort/$engine-1.wasm"
    node corpora/stream-order/traps.mjs --large-groups "$dir/cohort/$engine-0.wasm" "$dir/cohort/$engine-1.wasm"
  done
fi
