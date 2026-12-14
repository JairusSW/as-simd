#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-bitwise-groups}
case "$suite" in
  bitwise-groups) modes="mixed2 mixed4 mixed8 gp4 gp8";;
  native-bitwise) modes="loads2 loads4 loads4r loads8 loads8r";;
  bitwise-end-tiles) modes="endtiles4 endtiles8";;
  bitwise-preset) modes="auto"; test "$arch" = x64;;
  arm64-bitselect) modes="auto"; test "$arch" = arm64;;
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
    unset AS_SIMD_GROUPED_STORES AS_SIMD_BITWISE_LOADS AS_SIMD_BITWISE_END_TILES
    if [ "$suite" = arm64-bitselect ]; then
      (AS_SIMD_GROUP_BITSELECT=0 compile index --transform ./transform -o "$profile/control.wasm")
    elif [ "$suite" = bitwise-end-tiles ]; then
      AS_SIMD_BITWISE_END_TILES=0 compile index --transform ./transform -o "$profile/control.wasm"
    else
      compile index --transform ./transform -o "$profile/control.wasm"
    fi
    for mode in $modes; do
      if [ "$suite" = arm64-bitselect ]; then
        if [ "$engine" = wago ]; then
          compile index --transform ./transform -o "$profile/auto.wasm" -t "$profile/auto.wat"
        else
          AS_SIMD_GROUPED_STORES=loads4r compile index --transform ./transform \
            -o "$profile/auto.wasm" -t "$profile/auto.wat"
        fi
        awk '/^ \(func .*bitmapSelect \(param /{ selected=1; next } /^ \(func /{ selected=0 }
             selected && /loop .*as-simd-grouped-stores/ { grouped=1 }
             END { exit !grouped }' "$profile/auto.wat"
      elif [ "$mode" = auto ]; then
        AS_SIMD_BITWISE_LOADS=1 compile index --transform ./transform \
          -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
        if [ "$engine" = v8 ]; then
          cmp "$profile/control.wasm" "$profile/auto.wasm"
        else
          test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-bitwise-loads$' "$profile/auto.wat")" -eq 1
        fi
      elif [ "$suite" = bitwise-end-tiles ]; then
        AS_SIMD_BITWISE_END_TILES="${mode#endtiles}" compile index --transform ./transform \
          -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
        test "$(rg -c 'loop \$[^ ]+-as-simd-bitwise-end-tiles$' "$profile/$mode.wat")" -eq 1
      else
        AS_SIMD_GROUPED_STORES="$mode" compile index --transform ./transform \
          -o "$profile/$mode.wasm" -t "$profile/$mode.wat"
        expected=2
        if [ "$suite" = native-bitwise ]; then expected=3; fi
        test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$profile/$mode.wat")" -eq "$expected"
      fi
    done
    node corpora/check.mjs "$profile"/*.wasm
    if [ "$suite" = bitwise-preset ] || [ "$suite" = arm64-bitselect ] || [ "$suite" = bitwise-end-tiles ]; then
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
