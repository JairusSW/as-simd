#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/map-fanout
src=corpora/map-fanout/index.ts
asc=node_modules/.bin/asc
mkdir -p "$out"
for entry in plain:0 hand:1 hand4:2 hand-mixed:3; do
  "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use "HAND=${entry#*:}" -o "$out/${entry%:*}.wasm"
done
for target in "$@"; do
  dir="$out/$target"
  mkdir -p "$dir"
  for entry in control:0 interleaved:1 grouped:4 mixed:mixed extract:extract; do
    AS_SIMD_TARGET="${target%-*}" AS_SIMD_ENGINE="${target#*-}" AS_SIMD_MAP_OUTPUTS="${entry#*:}" \
      "$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/${entry%:*}.wasm"
  done
  for profile in plain hand hand4 hand-mixed; do
    ln -sf "../$profile.wasm" "$dir/$profile.wasm"
  done
  for pair in control:interleaved interleaved:grouped grouped:mixed mixed:extract; do
    if cmp -s "$dir/${pair%:*}.wasm" "$dir/${pair#*:}.wasm"; then
      echo "Expected distinct schedules $pair for $target" >&2
      exit 1
    fi
  done
  node corpora/map-fanout/check.mjs "$dir/plain.wasm" "$dir"/*.wasm
done
