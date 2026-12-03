#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/endian
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain hand old rot auto swizzle selected selected-words direct swar wide wide4 last live-plain live-auto; do
  hand=0 chains=0 rotate=0 words=0 width=1 last=0
  swizzle=0
  src=index
  set --
  case "$mode" in
    hand) hand=1 ;;
    swizzle) hand=2; set -- --transform ./transform ;;
    selected) chains=1; swizzle=1; set -- --transform ./transform ;;
    selected-words) src=swar; words=1; last=1; width=4; swizzle=1; set -- --transform ./transform ;;
    direct) hand=1; set -- --transform ./transform ;;
    old) set -- --transform ./transform ;;
    rot) rotate=1; set -- --transform ./transform ;;
    auto) chains=1; set -- --transform ./transform ;;
    swar) src=swar ;;
    wide|wide4) src=swar; words=1; set -- --transform ./transform; if [ "$mode" = wide4 ]; then width=4; fi ;;
    last) src=swar; words=1; last=1; width=4; set -- --transform ./transform ;;
    live-plain) src=live ;;
    live-auto) src=live; chains=1; words=1; width=4; last=1; set -- --transform ./transform ;;
  esac
  AS_SIMD_REVERSE_SWIZZLE=$swizzle AS_SIMD_WORD_PERM_LAST=$last AS_SIMD_ROTATE_BYTES=$rotate AS_SIMD_ROTATE_CHAINS=$chains AS_SIMD_WORD_PERMUTATIONS=$words AS_SIMD_WORD_PERM_WIDTH=$width node_modules/.bin/asc "corpora/endian/$src.ts" --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
for src in index swar; do
  node_modules/.bin/asc "corpora/endian/$src.ts" --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/default-$src.wasm"
done
cmp "$out/last.wasm" "$out/default-swar.wasm"
cmp "$out/auto.wasm" "$out/default-index.wasm"
cmp "$out/auto.wasm" "$out/direct.wasm"
AS_SIMD_WORD_PERMUTATIONS=1 node_modules/.bin/asc corpora/endian/swar.ts --config none --enable simd --enable threads --sharedMemory --maximumMemory 8 -O3 --transform ./transform -t "$out/shared.wat"
node_modules/.bin/asc corpora/endian/swar.ts --config none -O3 --transform ./transform -t "$out/scalar-only.wat"
for mode in intrinsic intrinsic-auto; do
  set --
  if [ "$mode" = intrinsic-auto ]; then set -- --transform ./transform; fi
  node_modules/.bin/asc corpora/endian/intrinsic.ts --config none --enable simd -O3 "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
node corpora/endian/check.mjs
# Compile the corpus application in isolation under the explicit x64 V8 profile.
dir=build/corpora/individual/packedByteSwap
mkdir -p "$dir"
echo 'export { packedByteSwap } from "../../../../corpora/applications/index";' > "$dir/app.ts"
for version in fixed selected; do
  if [ "$version" = fixed ]; then export AS_SIMD_REVERSE_SWIZZLE=0; else unset AS_SIMD_REVERSE_SWIZZLE; fi
  AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=v8 node_modules/.bin/asc "$dir/app.ts" --config none --enable simd -O3 --transform ./transform -o "$out/app-$version.wasm"
done
