#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
asc=node_modules/.bin/asc
fixture=corpora/byte-windows
out=build/row-windows
mkdir -p "$out"
for target in "$@"; do
  arch=${target%-*}
  engine=${target#*-}
  dir="$out/$target"
  mkdir -p "$dir"
  for profile in plain hand current rows-roll2 rows-roll4 rows-roll8 rows-pairs4; do
    set --
    hand=0
    mode=$profile
    case "$profile" in
      hand) hand=1 ;;
      current) set -- --transform ./transform; mode=0 ;;
      rows-*) set -- --transform ./transform ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_WINDOWS="$mode" \
      "$asc" "$fixture/rows.ts" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" \
      "$@" -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
    if [ "${profile#rows-}" != "$profile" ]; then
      [ "$(rg --count --include-zero 'i8x16.shuffle' "$dir/$profile.wat")" -ge 6 ]
      if cmp -s "$dir/$profile.wasm" "$dir/current.wasm"; then
        echo "$profile did not change $target" >&2
        exit 1
      fi
    fi
  done
  node "$fixture/check-native.mjs" --rows "$dir/plain.wasm" "$dir/hand.wasm" "$dir/current.wasm" \
    "$dir/rows-roll2.wasm" "$dir/rows-roll4.wasm" "$dir/rows-roll8.wasm" "$dir/rows-pairs4.wasm"
done
