#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
unset AS_SIMD_ENGINE
arch=${1:?pass x64 or arm64}
payloads=${2:-../json-as/assembly/__benches__/payloads}
out=build/utf-fallback
src="$out/source"
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/entry.ts "$src/direct-entry.ts"
cp corpora/utf-as/validator/public-entry.ts "$src/public-entry.ts"
cp corpora/utf-as/packed-words/scratch-entry.ts "$src/scratch-entry.ts"
asc=node_modules/.bin/asc
"$asc" "$src/public-entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"
"$asc" "$src/public-entry.ts" --config none --disable simd --exportRuntime -O3 -o "$out/$arch-library.wasm"
for mode in direct words grouped sparse wide adaptive default; do
  flag=$mode
  case "$mode" in
    direct|words) flag=0;;
  esac
  if [ "$mode" = words ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION=0 AS_SIMD_WORD_VALUES=1 \
      AS_SIMD_WORD_ASSIGNMENTS=1 AS_SIMD_WORD_LOCALS=1 AS_SIMD_WORD_LOCAL_SCOPES=1 \
      AS_SIMD_WORD_HELPERS=1 AS_SIMD_WORD_SHUFFLE_VALUES=1 AS_SIMD_WORD_REUSE_RESULTS=1 AS_SIMD_WORD_SCRATCH=0 \
      "$asc" "$src/direct-entry.ts" --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$mode.wasm"
  elif [ "$mode" = default ]; then
    (
      unset AS_SIMD_UTF8_SWAR_VALIDATION
      AS_SIMD_TARGET="$arch" "$asc" "$src/direct-entry.ts" --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$out/$arch-default.wasm"
    )
  else
    AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION="$flag" \
      "$asc" "$src/direct-entry.ts" --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$mode.wasm"
  fi
done
selected=adaptive
if [ "$arch" = x64 ]; then selected=wide; fi
cmp "$out/$arch-default.wasm" "$out/$arch-$selected.wasm"
set -- "$out/$arch-direct-check.wasm" "$out/$arch-grouped-check.wasm" "$out/$arch-sparse-check.wasm" "$out/$arch-wide-check.wasm"
for mode in direct grouped sparse wide; do
  flag=$mode
  if [ "$mode" = direct ]; then flag=0; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION="$flag" \
    "$asc" "$src/scratch-entry.ts" --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$mode-check.wasm"
done
node corpora/utf-as/packed-words/check.mjs "$@"
node corpora/utf-as/validator/run.mjs "$out" "$payloads" check \
  "$arch-direct" "$arch-library" "$arch-words" "$arch-grouped" "$arch-sparse" "$arch-wide" "$arch-default"
