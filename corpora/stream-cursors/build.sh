#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/stream-cursors
asc=node_modules/.bin/asc
mkdir -p "$out"
for profile in plain hand x64 groups end4 factor8 end8 factor16; do
  src=corpora/applications/index.ts
  factor=4
  sentinel=0
  groups=0
  set -- --transform ./transform
  case "$profile" in
    plain) set --;;
    hand) src=corpora/handwritten/index.ts; set --;;
    groups) groups=1;;
    end4) sentinel=1;;
    factor8) factor=8;;
    end8) factor=8; sentinel=1;;
    factor16) factor=16;;
  esac
  AS_SIMD_TARGET=x64 AS_SIMD_STORE_SENTINEL=$sentinel AS_SIMD_COUNT_GROUPS=$groups \
    AS_SIMD_MULTI_STREAM_FACTOR=$factor "$asc" "$src" --config none --enable simd -O3 \
    --exportRuntime "$@" -o "$out/$profile.wasm"
done
set -- "$out/plain.wasm" "$out/hand.wasm" "$out/x64.wasm" "$out/groups.wasm" "$out/end4.wasm" \
  "$out/factor8.wasm" "$out/end8.wasm" "$out/factor16.wasm"
node corpora/check.mjs "$@"
node corpora/stream-order/traps.mjs "$@"

for profile in 0 1; do
  AS_SIMD_TARGET=x64 AS_SIMD_STORE_SENTINEL=$profile AS_SIMD_MULTI_STREAM_FACTOR=8 \
    "$asc" corpora/compact-backedge/live.ts --config none --enable simd -O3 \
    --transform ./transform -o "$out/live-$profile.wasm"
done
node corpora/compact-backedge/live.mjs "$out/live-0.wasm" "$out/live-1.wasm"
