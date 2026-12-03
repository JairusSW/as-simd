#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/vector-equality
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off on hand late combined gp mix vectors; do
  hand=0; on=0; late=0
  set -- --transform ./transform
  case $mode in plain) set -- ;; on) on=1 ;; hand) hand=1 ;; gp) hand=2; set -- ;; mix) hand=3; set -- ;; vectors) hand=4; set -- ;; late) late=1 ;; combined) late=1; on=1 ;; esac
  AS_SIMD_SCHEDULE_EQUALITY=0 AS_SIMD_LATE_LOOPS=$late AS_SIMD_WHOLE_EQUALITY=$on node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
root=$PWD
pkg=${UTF_AS_DIR:-$root/../utf-as}
mkdir -p "$out/node_modules"
ln -sfn "$pkg" "$out/node_modules/utf-as"
ln -sfn "$root" "$out/node_modules/as-simd"
cp corpora/vector-equality/installed.ts "$out/installed.ts"
for mode in plain off on late combined; do
  on=0; late=0; set -- --transform as-simd
  case $mode in plain) set -- ;; on) on=1 ;; late) late=1 ;; combined) late=1; on=1 ;; esac
  (cd "$out"; AS_SIMD_SCHEDULE_EQUALITY=0 AS_SIMD_LATE_LOOPS=$late AS_SIMD_WHOLE_EQUALITY=$on "$root/node_modules/.bin/asc" installed.ts --config none --enable simd --exportRuntime -O3 "$@" -o "utf-$mode.wasm" -t "utf-$mode.wat")
done
node corpora/vector-equality/utf.mjs "$out/utf-plain.wasm" "$out/utf-off.wasm" "$out/utf-on.wasm" "$out/utf-late.wasm" "$out/utf-combined.wasm" --verify
node corpora/vector-equality/check.mjs
AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/x64.wasm" -t "$out/x64.wat"
cmp "$out/x64.wasm" "$out/combined.wasm"
node_modules/.bin/asc corpora/vector-equality/index.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/portable-default.wasm"
cmp "$out/portable-default.wasm" "$out/combined.wasm"
for mode in plain x64; do
  set --
  if [ "$mode" = x64 ]; then set -- --transform ./transform; fi
  AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/vector-equality/live.ts --config none --enable simd -O3 "$@" -o "$out/live-$mode.wasm"
done
node corpora/vector-equality/live.mjs
