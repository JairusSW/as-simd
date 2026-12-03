#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/zlib
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
export AS_SIMD_COPY_CHECKSUM=0
for mode in plain off auto hand mixed pairs; do
  hand=0; set --
  case "$mode" in
    off) export AS_SIMD_WEIGHTED_BYTES=0; set -- --transform ./transform;;
    auto) export AS_SIMD_WEIGHTED_BYTES=1; set -- --transform ./transform;;
    hand) hand=1;;
    mixed) hand=2;;
    pairs) hand=3;;
  esac
  for entry in encode app; do
    node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$entry-$mode.wasm" -t "$out/$entry-$mode.wat"
  done
done
for mode in swar swar-off swar-hand indexed indexed-off indexed-hand; do
  hand=0; rule=1; indices=0
  case "$mode" in indexed) indices=1;; indexed-off) indices=1; rule=0;; indexed-hand) indices=1; rule=0; hand=4;; swar-off) rule=0;; swar-hand) rule=0; hand=4;; esac
  for entry in encode app; do
    AS_SIMD_INTEGER_INDICES=$indices AS_SIMD_WEIGHTED_BYTES=$rule AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none --disable simd -O3 --use HAND=$hand --transform ./transform --exportRuntime -o "$out/$entry-$mode.wasm" -t "$out/$entry-$mode.wat"
  done
done
node corpora/zlib/check.mjs
unset AS_SIMD_WEIGHTED_BYTES
for target in portable arm64 x64; do
  (
    unset AS_SIMD_TARGET
    if [ "$target" != portable ]; then export AS_SIMD_TARGET="$target"; fi
    node_modules/.bin/asc corpora/zlib/app.ts --config none --enable simd -O3 --transform ./transform --use HAND=0 -o "$out/default-$target.wasm"
  )
  cmp "$out/default-$target.wasm" "$out/app-auto.wasm"
done
for kind in negative shared; do
  entry=near-misses; set --
  if [ "$kind" = shared ]; then entry=encode; set -- --sharedMemory --maximumMemory 16 --enable threads; fi
  AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none --enable simd -O3 --use HAND=0 --transform ./transform "$@" -t "$out/$kind.wat" -o "$out/$kind.wasm"
  if grep -q 'i32x4.dot_i16x8_s' "$out/$kind.wat"; then
    echo "Unexpected weighted sum in $kind" >&2; exit 1
  fi
done
for target in portable arm64 x64; do
  (
    unset AS_SIMD_TARGET
    if [ "$target" != portable ]; then export AS_SIMD_TARGET="$target"; fi
    node_modules/.bin/asc corpora/zlib/app.ts --config none --disable simd -O3 --use HAND=0 --transform ./transform --exportRuntime -o "$out/current-swar-$target.wasm"
  )
  cmp "$out/current-swar-$target.wasm" "$out/app-indexed.wasm"
done
