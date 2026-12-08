#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
arch=$1
name=$2
out="$root/build/corpora/json-window/$arch"
models="$root/build/corpora/json-window/models"
upstream="$root/build/corpora/json-window/upstream"
src="$models/$name.ts"
asc="$root/node_modules/.bin/asc"
mkdir -p "$out"
for profile in plain 0 1 prefix4; do
  set -- --transform ./transform
  case "$profile" in plain) set --;; esac
  group=0
  prefix=1
  case "$profile" in
    1) group=1;;
    prefix4) group=1; prefix=4;;
  esac
  JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch" AS_SIMD_GROUP_SCANS=1 \
    AS_SIMD_WINDOW_SCAN_GROUPS=$group AS_SIMD_WINDOW_SCAN_PREFIX=$prefix "$asc" "$src" \
    --config none --enable simd -O3 --exportRuntime --transform "$upstream/transform" "$@" \
    -o "$out/$name-$profile.wasm"
done
