#!/bin/sh
set -eu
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
for mode in native x64 jsc swar; do
  case "$mode" in
    native) set -- --enable simd ;;
    x64|jsc) set -- --enable simd --transform as-simd ;;
    swar) set -- --transform as-simd ;;
  esac
  AS_SIMD_ENGINE="$mode" AS_SIMD_TARGET=x64 "$root/node_modules/.bin/asc" index.ts --config none -O3 --exportRuntime "$@" -o "$out/installed-utf-$mode.wasm"
done
node "$root/corpora/utf-as/run.mjs" "$out"/installed-utf-*.wasm --verify
