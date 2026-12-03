#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/endian
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain hand old rot auto direct swar wide wide4 live-plain live-auto; do
  hand=0 chains=0 rotate=0 words=0 width=1
  src=index
  set --
  case "$mode" in
    hand) hand=1 ;;
    direct) hand=1; set -- --transform ./transform ;;
    old) set -- --transform ./transform ;;
    rot) rotate=1; set -- --transform ./transform ;;
    auto) chains=1; set -- --transform ./transform ;;
    swar) src=swar ;;
    wide|wide4) src=swar; words=1; set -- --transform ./transform; if [ "$mode" = wide4 ]; then width=4; fi ;;
    live-plain) src=live ;;
    live-auto) src=live; chains=1; words=1; width=4; set -- --transform ./transform ;;
  esac
  AS_SIMD_ROTATE_BYTES=$rotate AS_SIMD_ROTATE_CHAINS=$chains AS_SIMD_WORD_PERMUTATIONS=$words AS_SIMD_WORD_PERM_WIDTH=$width node_modules/.bin/asc "corpora/endian/$src.ts" --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
cmp "$out/auto.wasm" "$out/direct.wasm"
AS_SIMD_WORD_PERMUTATIONS=1 node_modules/.bin/asc corpora/endian/swar.ts --config none --enable simd --enable threads --sharedMemory --maximumMemory 8 -O3 --transform ./transform -t "$out/shared.wat"
node_modules/.bin/asc corpora/endian/swar.ts --config none -O3 --transform ./transform -t "$out/scalar-only.wat"
node corpora/endian/check.mjs
