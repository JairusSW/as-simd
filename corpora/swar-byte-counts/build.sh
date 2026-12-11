#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
out="build/swar-byte-counts/$arch"
if [ "${2:-}" = packed ]; then out="build/swar-byte-counts-packed/$arch"; fi
asc=node_modules/.bin/asc
export AS_SIMD_WORD_LANE_ALGEBRA=0
mkdir -p "$out"
"$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --enable simd -o "$out/plain.wasm"
"$asc" corpora/handwritten/index.ts --config none --exportRuntime -O3 --enable simd -o "$out/hand.wasm"
for variant in control prior value auto; do
  counts=0
  sparse=0
  case "$variant" in
    prior) sparse=local;;
    value) if [ "${2:-}" = packed ]; then counts=direct; else counts=1; fi;;
    auto) if [ "${2:-}" = packed ]; then counts=pack; else counts=direct; fi;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_INLINE_WORDS=masks AS_SIMD_WORD_BYTE_COUNTS="$counts" AS_SIMD_SPARSE_COUNTS="$sparse" AS_SIMD_WORD_LOCALS=0 \
    "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform \
    -o "$out/$variant.wasm" -t "$out/$variant.wat"
done
expected=2
if [ "${2:-}" = packed ]; then expected=1; fi
awk -v counts="$expected" '
  function check() {
    if (scanner && (loads != 2 || popcounts != counts || calls)) invalid = 1
  }
  /^ \(func / {
    check()
    scanner = $2 ~ /^\$corpora\/applications\/(text|json)\//
    loads = popcounts = calls = 0
    scanners += scanner
  }
  scanner && $1 == "i64.load" { ++loads }
  scanner && $1 == "i64.popcnt" { ++popcounts }
  scanner && $1 == "call" { ++calls }
  END { check(); if (scanners != 11 || invalid) exit 1 }
' "$out/auto.wat"
if [ "${2:-}" != packed ]; then
  (
    unset AS_SIMD_WORD_BYTE_COUNTS AS_SIMD_SPARSE_COUNTS AS_SIMD_INLINE_WORDS
    AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LOCALS=0 "$asc" corpora/applications/index.ts --config none --exportRuntime \
      -O3 --disable simd --transform ./transform -o "$out/default.wasm"
  )
  cmp "$out/default.wasm" "$out/auto.wasm"
fi
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/prior.wasm" "$out/value.wasm" "$out/auto.wasm"
node corpora/swar-byte-counts/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm" "$out/value.wasm"
for variant in 0 1 direct pack; do
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_BYTE_COUNTS="$variant" "$asc" corpora/swar-byte-counts/edges.ts \
    --config none --exportRuntime -O3 --disable simd --transform ./transform -o "$out/edge-$variant.wasm"
done
node corpora/swar-byte-counts/check.mjs --edges "$out"/edge-*.wasm
