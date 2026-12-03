#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_HORIZONTAL_SUM=0
root=$PWD
out=build/corpora/specialization
pkg=${UTF_AS_DIR:-$root/../utf-as}
mkdir -p "$out/node_modules"
ln -sfn "$pkg" "$out/node_modules/utf-as"
ln -sfn "$root" "$out/node_modules/as-simd"
cp corpora/vector-equality/installed.ts "$out/encoder.ts"
cp corpora/utf-as/installed.ts "$out/transcode.ts"
for source in encoder transcode; do
  for mode in off on; do
    set --
    if [ "$mode" = on ]; then set -- --transform "$root/corpora/specialization/inject.mjs"; fi
    (cd "$out"; AS_SIMD_TARGET=x64 "$root/node_modules/.bin/asc" "$source.ts" --config none --enable simd --exportRuntime -O3 "$@" --transform as-simd -o "$source-$mode.wasm")
  done
done
node corpora/vector-equality/utf.mjs "$out/encoder-off.wasm" "$out/encoder-on.wasm" --verify
node corpora/utf-as/run.mjs "$out/transcode-off.wasm" "$out/transcode-on.wasm" --verify
