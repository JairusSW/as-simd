#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:?pass x64 or arm64}
payloads=${2:-../json-as/assembly/__benches__/payloads}
out=build/utf-native-dirty
src="$out/source"
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/entry.ts "$src/entry.ts"
cp corpora/utf-as/validator/public-entry.ts "$src/public-entry.ts"
cp corpora/utf-as/native-dirty/masks-entry.ts "$src/masks-entry.ts"
asc=node_modules/.bin/asc
"$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"
"$asc" "$src/masks-entry.ts" --config none --enable simd -O3 -o "$out/$arch-masks-plain.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_UTF8_DIRTY_BLOCKS=merged \
  "$asc" "$src/masks-entry.ts" --config none --enable simd -O3 --transform ./transform -o "$out/$arch-masks-merged.wasm"
node corpora/utf-as/native-dirty/check.mjs "$out/$arch-masks-plain.wasm" "$out/$arch-masks-merged.wasm"

engines="v8 jsc"
if [ "$arch" = x64 ]; then engines="$engines wago"; fi
for engine in $engines; do
  set -- "$arch-plain"
  for profile in off:0 clean2:2 clean4:4 offset4:offset4 merged:1 merged2:2 mergedOffset4:offset4; do
    mode=${profile%:*}
    grouping=${profile#*:}
    case "$mode" in merged*) dirty=merged;; *) dirty=0;; esac
    stem="$arch-$engine-$mode"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS="$grouping" AS_SIMD_UTF8_DIRTY_BLOCKS="$dirty" \
      "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$stem.wasm"
    set -- "$@" "$stem"
  done
  case "$arch-$engine" in
    x64-*) cp "$out/$arch-$engine-off.wasm" "$out/$arch-current-$engine.wasm";;
    arm64-*)
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF8_DIRTY_BLOCKS=0 \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-current-$engine.wasm";;
  esac
  if [ "$arch" = x64 ] && [ "$engine" != wago ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-default.wasm"
    cmp "$out/$arch-$engine-merged.wasm" "$out/$arch-$engine-default.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" "$src/public-entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-public.wasm"
    set -- "$@" "$arch-$engine-public"
  fi
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check "$@"
done
