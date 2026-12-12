#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint}
src=corpora/map-fanout/float-fingerprint.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/plain.wasm"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=1 -o "$out/hand.wasm"
AS_SIMD_OPTIMIZE=0 "$asc" "$src" --config none --disable simd -O3 --exportRuntime --use HAND=0 \
  --transform ./transform -o "$out/direct.wasm"
wasm-tools validate --features all,-simd,-relaxed-simd "$out/direct.wasm"
node corpora/map-fanout/check.mjs --owned-memory "$out/plain.wasm" "$out/direct.wasm"
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  presets="default:"
  case "$target" in x64-*) presets="$presets auto:" ;; esac
  for entry in $presets grouped:4 extract:word-extract pipeline-index:words-pipeline-index \
      pipeline-vector:words-pipeline-vector pipeline-shared:words-pipeline-shared \
      pipeline-first:words-pipeline-shared-first; do
    (
      unset AS_SIMD_MAP_OUTPUTS AS_SIMD_MAP_WORD_PIPELINE
      if [ -n "${entry#*:}" ]; then export AS_SIMD_MAP_OUTPUTS="${entry#*:}"; fi
      case "$target:${entry%:*}" in x64-*:default) export AS_SIMD_MAP_WORD_PIPELINE=0 ;; esac
      AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" \
        "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
        -o "$dir/${entry%:*}.wasm" --textFile "$dir/${entry%:*}.wat"
    )
  done
  ln -sf ../plain.wasm "$dir/plain.wasm"
  ln -sf ../hand.wasm "$dir/hand.wasm"
  ln -sf ../direct.wasm "$dir/direct.wasm"
  if cmp -s "$dir/pipeline-shared.wasm" "$dir/pipeline-first.wasm"; then
    echo "Expected independent GP work to move across SIMD work on $target" >&2
    exit 1
  fi
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir/default.wasm" "$dir/extract.wasm" \
    "$dir/grouped.wasm" "$dir/hand.wasm" "$dir/pipeline-index.wasm" "$dir/pipeline-vector.wasm" \
    "$dir/pipeline-shared.wasm" "$dir/pipeline-first.wasm"
  case "$target" in
    x64-wago) cmp "$dir/auto.wasm" "$dir/pipeline-index.wasm" ;;
    x64-v8|x64-jsc) cmp "$dir/auto.wasm" "$dir/pipeline-vector.wasm" ;;
  esac
  awk '
    /loop \$.*as-simd-outputs-group/ { group = 1 }
    /loop \$.*as-simd-outputs-tail/ { group = 0 }
    group && $1 == "v128.load" { loads++ }
    group && $1 == "i64.load" { duplicate++ }
    group && $1 == "i64x2.extract_lane" { extracts++ }
    group && $1 == "i64.mul" { gp++ }
    group && $1 == "f32x4.mul" { fp++ }
    END { exit loads != 8 || duplicate || extracts != 16 || gp < 16 || fp < 4 }
  ' "$dir/pipeline-shared.wat"
done
