#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=$PWD
arch=${1:-x64}
out="$root/build/corpora/json-window/$arch"
asc="$root/node_modules/.bin/asc"
mkdir -p "$out"
for profile in plain 0 1 prefix4 hand hand-auto; do
  set -- --transform ./transform
  source=corpora/json-as/window-scan/index.ts
  handBits=0
  case "$profile" in
    plain) set --;;
    hand) set --; source=corpora/json-as/window-scan/hand.ts;;
    hand-auto) handBits=1; source=corpora/json-as/window-scan/hand.ts;;
  esac
  group=0
  prefix=1
  case "$profile" in
    1) group=1;;
    prefix4) group=1; prefix=4;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_GROUP_SCANS=1 AS_SIMD_WINDOW_SCAN_GROUPS=$group \
    AS_SIMD_WINDOW_SCAN_PREFIX=$prefix "$asc" "$source" \
    --config none --enable simd -O3 --exportRuntime --use HAND_BITS=$handBits "$@" -o "$out/scan-$profile.wasm"
done
node corpora/json-as/window-scan/check.mjs "$out"
