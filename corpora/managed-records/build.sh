#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
unset AS_SIMD_PACK_PREFIX AS_SIMD_PERMUTATIONS AS_SIMD_FLAG_COUNTS AS_SIMD_LOOP_CONSTANTS AS_SIMD_TARGET AS_SIMD_ENGINE
out=build/corpora/managed-records
mkdir -p "$out"
asc=node_modules/.bin/asc
src=corpora/managed-records
for mode in native native-auto boxed inline auto hand; do
  set --
  file=index
  managed=1
  fusion=1
  case $mode in
    native) set -- --enable simd ;;
    native-auto) set -- --enable simd --transform ./transform ;;
    hand) file=hand ;;
    boxed) managed=0; set -- --transform ./transform ;;
    inline) fusion=0; set -- --transform ./transform ;;
    auto) set -- --transform ./transform ;;
  esac
  AS_SIMD_MANAGED_FUSION=$fusion AS_SIMD_MANAGED_FIELDS=$managed "$asc" "$src/$file.ts" --config none --exportRuntime -O3 "$@" -o "$out/$mode.wasm"
done
node corpora/managed-records/check.mjs
