#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/compact-backedge
mkdir -p "$out"
for mode in off on separate relative; do
  case $mode in
    off|on)
      flag=0
      if [ "$mode" = on ]; then flag=1; fi
      AS_SIMD_COMPACT_BACKEDGE=$flag AS_SIMD_TARGET= AS_SIMD_PORTABLE_STREAMS=0 node_modules/.bin/asc corpora/relative-pointers/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/$mode.wasm"
      ;;
    separate|relative)
      flag=0
      if [ "$mode" = relative ]; then flag=1; fi
      node_modules/.bin/asc corpora/compact-backedge/cursors.ts --config none --enable simd -O3 --use RELATIVE=$flag -o "$out/$mode.wasm"
      ;;
  esac
done
node corpora/check.mjs "$out/off.wasm" "$out/on.wasm" "$out/separate.wasm" "$out/relative.wasm"
AS_SIMD_TARGET= AS_SIMD_COMPACT_CURSOR=1 AS_SIMD_PORTABLE_STREAMS=0 node_modules/.bin/asc corpora/relative-pointers/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/auto.wasm"
sed 's|../applications/buffers|../../../corpora/handwritten/buffers|' corpora/relative-pointers/index.ts > "$out/hand.ts"
node_modules/.bin/asc "$out/hand.ts" --config none --enable simd -O3 -o "$out/hand.wasm"
node corpora/check.mjs "$out/off.wasm" "$out/auto.wasm" "$out/hand.wasm"
node corpora/compact-backedge/check.mjs "$out/off.wasm" "$out/auto.wasm" "$out/on.wasm" "$out/separate.wasm" "$out/relative.wasm" "$out/hand.wasm"
for mode in off auto; do
  flag=0
  if [ "$mode" = auto ]; then flag=1; fi
  AS_SIMD_TARGET= AS_SIMD_COMPACT_CURSOR=$flag AS_SIMD_PORTABLE_STREAMS=0 node_modules/.bin/asc corpora/compact-backedge/live.ts --config none --enable simd -O3 --transform ./transform -o "$out/live-$mode.wasm"
done
node corpora/compact-backedge/live.mjs
for mode in group x64; do
  flag=0
  if [ "$mode" = group ]; then flag=1; fi
  AS_SIMD_TARGET=x64 AS_SIMD_GROUP_CURSOR=$flag node_modules/.bin/asc corpora/relative-pointers/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/$mode.wasm"
done
node corpora/check.mjs "$out/off.wasm" "$out/group.wasm" "$out/x64.wasm"
node corpora/compact-backedge/check.mjs "$out/off.wasm" "$out/group.wasm" "$out/x64.wasm"
# Reproduce the earlier single-vector ARM64/JSC schedule.
(
  unset AS_SIMD_COMPACT_CURSOR AS_SIMD_COMPACT_BACKEDGE
  AS_SIMD_PORTABLE_STREAMS=0 AS_SIMD_ENGINE=jsc AS_SIMD_TARGET=arm64 node_modules/.bin/asc corpora/relative-pointers/index.ts --config none --enable simd -O3 --transform ./transform -o "$out/arm-jsc.wasm"
)
cmp "$out/auto.wasm" "$out/arm-jsc.wasm"
