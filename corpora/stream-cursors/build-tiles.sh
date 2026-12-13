#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-tiles}
variants="control loads8r tiles4 tiles8 tiles8r auto"
dir="build/stream-tiles/$arch"
case "$suite" in
  preset) variants="control auto" ;;
  pairs) variants="control pairs4 pairs8 pairs8r pairs4m auto"; dir="build/stream-pairs/$arch" ;;
  pipeline) variants="control tiles4 tiles8r pipeline4 pipeline8r pipeline4c"; dir="build/stream-pipeline/$arch" ;;
  outline) variants="control outline"; dir="build/stream-outlined/$arch" ;;
esac
asc=node_modules/.bin/asc
mkdir -p "$dir"
for variant in plain hand; do
  source=corpora/applications/index.ts
  if [ "$variant" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$dir/$variant.wasm"
done
if [ "$suite" = pipeline ]; then
  for variant in plain pipeline4 pipeline8r pipeline4c; do
    set --
    if [ "$variant" != plain ]; then set -- --transform ./transform; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_GROUPED_STORES="$variant" "$asc" corpora/compact-backedge/live.ts \
      --config none --enable simd -O3 "$@" -o "$dir/live-$variant.wasm"
    if [ "$variant" != plain ]; then
      node corpora/compact-backedge/live.mjs --large-groups "$dir/live-plain.wasm" "$dir/live-$variant.wasm"
    fi
  done
fi
if [ "$suite" = outline ]; then
  for flag in 0 1; do
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_OUTLINE_STREAM_TAIL="$flag" \
      "$asc" corpora/compact-backedge/live.ts --config none --enable simd -O3 --transform ./transform \
      -o "$dir/live-$flag.wasm"
  done
  cmp "$dir/live-0.wasm" "$dir/live-1.wasm"
fi
for engine in v8 jsc wago; do
  dest="$dir/$engine"
  mkdir -p "$dest"
  for variant in plain hand; do cp "$dir/$variant.wasm" "$dest/$variant.wasm"; done
  for variant in $variants; do
    (
      unset AS_SIMD_GROUPED_STORES
      if [ "$suite" = outline ]; then
        unset AS_SIMD_STREAM_PRESET
        if [ "$variant" = outline ]; then
          export AS_SIMD_OUTLINE_STREAM_TAIL=1
        else
          export AS_SIMD_OUTLINE_STREAM_TAIL=0
        fi
      elif [ "$variant" = auto ]; then
        unset AS_SIMD_STREAM_PRESET
      elif [ "$suite" = pipeline ]; then
        unset AS_SIMD_STREAM_PRESET
        if [ "$variant" != control ]; then export AS_SIMD_GROUPED_STORES=$variant; fi
      elif [ "$suite" = pairs ]; then
        unset AS_SIMD_STREAM_PRESET
        if [ "$arch-$engine" = arm64-v8 ]; then export AS_SIMD_STREAM_PRESET=0; fi
        if [ "$variant" != control ]; then export AS_SIMD_GROUPED_STORES=$variant; fi
      else
        export AS_SIMD_STREAM_PRESET=0
        if [ "$variant" != control ]; then export AS_SIMD_GROUPED_STORES=$variant; fi
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" corpora/applications/index.ts \
        --config none --enable simd --exportRuntime -O3 --transform ./transform \
        -o "$dest/$variant.wasm" -t "$dest/$variant.wat"
    )
    case "$variant" in
      outline) rg -q 'call \$[^ ]+\.as-simd-ordered-tail' "$dest/$variant.wat" ;;
      pairs*m) test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$dest/$variant.wat")" -eq 2 ;;
      tiles*|pairs*|pipeline*) test "$(rg -c 'loop \$[^ ]+-as-simd-grouped-stores$' "$dest/$variant.wat")" -eq 5 ;;
      auto)
        if [ "$suite" = pairs ]; then
          if [ "$arch-$engine" = arm64-v8 ]; then
            test "$(rg -c 'loop \$[^ ]+-as-simd-stream-preset$' "$dest/$variant.wat")" -eq 4
          else
            cmp "$dest/control.wasm" "$dest/auto.wasm"
          fi
        elif [ "$arch" = x64 ]; then
          expected=2
          if [ "$engine" = wago ]; then expected=1; fi
          test "$(rg -c 'loop \$[^ ]+-as-simd-stream-preset$' "$dest/$variant.wat")" -eq "$expected"
        elif [ "$engine" != v8 ]; then
          cmp "$dest/control.wasm" "$dest/auto.wasm"
        else
          test "$(rg -c 'loop \$[^ ]+-as-simd-stream-preset$' "$dest/$variant.wat")" -eq 4
        fi;;
    esac
  done
  set -- "$dest/plain.wasm"
  for variant in $variants; do set -- "$@" "$dest/$variant.wasm"; done
  node corpora/check.mjs "$@" "$dest/hand.wasm"
  node corpora/stream-order/traps.mjs --large-groups "$@"
done
