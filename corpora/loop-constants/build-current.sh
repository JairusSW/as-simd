#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora
asc=node_modules/.bin/asc
src=corpora/applications/index.ts
mkdir -p "$out"
export AS_SIMD_FOLDED_RANGES=0
for profile in portable arm64 x64 jsc; do
  target=$profile
  if [ "$profile" = jsc ]; then target=x64; fi
  AS_SIMD_LOOP_CONSTANTS=1 AS_SIMD_PORTABLE_PREDICATES=0 AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$profile" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-invariants-$profile.wasm"
done
for profile in default arm64 x64; do
  target=$profile
  if [ "$profile" = default ]; then target=""; fi
  AS_SIMD_LOOP_CONSTANTS=1 AS_SIMD_PORTABLE_PREDICATES=1 AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-current-$profile.wasm"
done
for profile in portable x64; do
  AS_SIMD_FOLDED_RANGES=1 AS_SIMD_LOOP_CONSTANTS=1 AS_SIMD_PORTABLE_PREDICATES=1 AS_SIMD_TARGET="$profile" "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-folded-$profile.wasm"
done
# Check the ordinary compiler entry point against the measured no-hint profile.
(
  unset AS_SIMD_FOLDED_RANGES AS_SIMD_LOOP_CONSTANTS AS_SIMD_PORTABLE_PREDICATES AS_SIMD_TARGET AS_SIMD_ENGINE
  "$asc" "$src" --config none --enable simd -O3 --transform ./transform -o "$out/index-drop-in.wasm"
)
cmp "$out/index-drop-in.wasm" "$out/index-folded-portable.wasm"
"$asc" corpora/loop-constants/hand.ts --config none --enable simd -O3 -o "$out/invariant-hand.wasm"
node corpora/check.mjs "$out/index-native.wasm" "$out"/index-current-*.wasm "$out"/index-invariants-*.wasm "$out"/index-folded-*.wasm
node corpora/check.mjs "$out/invariant-hand.wasm" "$out/index-current-x64.wasm"
