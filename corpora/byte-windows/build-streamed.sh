#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
out=build/window-streamed/$arch
fixture=corpora/byte-windows
asc=node_modules/.bin/asc
mkdir -p "$out/rows"

build() {
  local_source=$1
  local_output=$2
  shift 2
  "$asc" "$fixture/$local_source.ts" --config none --enable simd -O3 --exportRuntime "$@" -o "$local_output"
}

build index "$out/plain.wasm"
build hand-pairs "$out/hand8.wasm" --use STRATEGY=8
build live-pairs "$out/live-plain.wasm"
build rows "$out/rows/plain.wasm" --use HAND=0
for profile in roll4 roll4-index roll-stream4-index pairs4 pairs4-index pairs-stream4-index; do
  AS_SIMD_TARGET="$arch" AS_SIMD_NATIVE_WINDOWS="$profile" \
    build index "$out/$profile.wasm" --transform ./transform
  AS_SIMD_TARGET="$arch" AS_SIMD_NATIVE_WINDOWS="$profile" \
    build live-pairs "$out/live-$profile.wasm" --transform ./transform
done
for profile in rows-roll4 rows-roll-stream4-index; do
  AS_SIMD_TARGET="$arch" AS_SIMD_NATIVE_WINDOWS="$profile" \
    build rows "$out/rows/$profile.wasm" --use HAND=0 --transform ./transform
done
for family in roll pairs; do
  if cmp -s "$out/${family}4-index.wasm" "$out/$family-stream4-index.wasm"; then
    echo "The streamed $family schedule did not change the module" >&2
    exit 1
  fi
done
if cmp -s "$out/rows/rows-roll4.wasm" "$out/rows/rows-roll-stream4-index.wasm"; then
  echo "The streamed row schedule did not change the module" >&2
  exit 1
fi
node "$fixture/check-native.mjs" "$out/plain.wasm" "$out/hand8.wasm" \
  "$out/roll4.wasm" "$out/roll4-index.wasm" "$out/roll-stream4-index.wasm" \
  "$out/pairs4.wasm" "$out/pairs4-index.wasm" "$out/pairs-stream4-index.wasm"
node "$fixture/check-native.mjs" "$out/live-plain.wasm" "$out/live-roll-stream4-index.wasm" "$out/live-pairs-stream4-index.wasm"
node "$fixture/check-native.mjs" --rows "$out/rows/plain.wasm" "$out/rows/rows-roll4.wasm" "$out/rows/rows-roll-stream4-index.wasm"
