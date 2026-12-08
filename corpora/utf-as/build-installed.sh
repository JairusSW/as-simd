#!/bin/sh
set -eu
# Reproduce the conversion modules recorded before grouped vector packing.
export AS_SIMD_PACK_PREFIX=0
cd "$(dirname "$0")/../.."
root=$PWD
pkg=$(cd "${UTF_AS_DIR:-../utf-as}" && pwd)
out="$root/build/corpora"
stage="$out/installed-utf"
mkdir -p "$stage/node_modules"
ln -sfn "$pkg" "$stage/node_modules/utf-as"
ln -sfn "$root" "$stage/node_modules/as-simd"
cp corpora/utf-as/installed.ts "$stage/index.ts"
cd "$stage"
case "${1:-}" in
arithmetic|arithmetic-offsets)
  for variant in 0 1; do
    preset=$variant
    offsets=0
    if [ "$1" = arithmetic-offsets ]; then
      preset=1
      offsets=$variant
    fi
    AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=jsc AS_SIMD_WORD_ARITHMETIC=$preset \
      AS_SIMD_WORD_BYTE_EXTREMA=0 AS_SIMD_WORD_BROADCAST_MULTIPLY=off \
      AS_SIMD_WORD_IMMEDIATE_OFFSETS=$offsets \
      "$root/node_modules/.bin/asc" index.ts --config none --disable simd -O3 \
      --exportRuntime --transform as-simd -o "$out/installed-utf-$1-$variant.wasm"
  done
  node "$root/corpora/utf-as/run.mjs" "$out"/installed-utf-"$1"-[01].wasm --verify
  exit;;
esac
for mode in native x64 jsc swar current current-x64; do
  case "$mode" in
    native) set -- --enable simd ;;
    x64|jsc|current|current-x64) set -- --enable simd --transform as-simd ;;
    swar) set -- --transform as-simd ;;
  esac
  target=x64
  invariants=0
  case "$mode" in
    current) target=portable; invariants=1 ;;
    current-x64) invariants=1 ;;
  esac
  AS_SIMD_LOOP_CONSTANTS="$invariants" AS_SIMD_ENGINE="$mode" AS_SIMD_TARGET="$target" "$root/node_modules/.bin/asc" index.ts --config none -O3 --exportRuntime "$@" -o "$out/installed-utf-$mode.wasm"
done
node "$root/corpora/utf-as/run.mjs" "$out"/installed-utf-*.wasm --verify
