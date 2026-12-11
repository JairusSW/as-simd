#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-tiles}
variants="control loads8r tiles4 tiles8 tiles8r auto"
dir="build/stream-tiles/$arch"
case "$suite" in
  preset) variants="control auto" ;;
  pairs) variants="control pairs4 pairs8 pairs8r pairs4m"; dir="build/stream-pairs/$arch" ;;
esac
asc=node_modules/.bin/asc
mkdir -p "$dir"
for variant in plain hand; do
  source=corpora/applications/index.ts
  if [ "$variant" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/$variant.wasm"
done
for engine in v8 jsc wago; do
  dest="$dir/$engine"
  mkdir -p "$dest"
  for variant in plain hand; do cp "$dir/$variant.wasm" "$dest/$variant.wasm"; done
  for variant in $variants; do
    (
      unset AS_SIMD_GROUPED_STORES
      if [ "$suite" = pairs ]; then
        unset AS_SIMD_STREAM_PRESET
        if [ "$variant" != control ]; then export AS_SIMD_GROUPED_STORES=$variant; fi
      elif [ "$variant" = auto ]; then
        unset AS_SIMD_STREAM_PRESET
      else
        export AS_SIMD_STREAM_PRESET=0
        if [ "$variant" != control ]; then export AS_SIMD_GROUPED_STORES=$variant; fi
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" corpora/applications/index.ts \
        --config none --enable simd --exportRuntime -O3 --transform ./transform \
        -o "$dest/$variant.wasm" -t "$dest/$variant.wat"
    )
    case "$variant" in
      pairs*m) test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$dest/$variant.wat")" -eq 2 ;;
      tiles*|pairs*) test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$dest/$variant.wat")" -eq 5 ;;
      auto)
        if [ "$arch" = x64 ]; then
          expected=2
          if [ "$engine" = wago ]; then expected=1; fi
          test "$(rg -c 'loop \$[^ ]+-as-simd-stream-preset$' "$dest/$variant.wat")" -eq "$expected"
        else
          cmp "$dest/control.wasm" "$dest/auto.wasm"
        fi;;
    esac
  done
  set -- "$dest/plain.wasm"
  for variant in $variants; do set -- "$@" "$dest/$variant.wasm"; done
  node corpora/check.mjs "$@" "$dest/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$@"
done
