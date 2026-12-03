#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/corpora/horizontal-sum
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for mode in plain off on auto hand direct; do
  hand=0; enabled=0; schedule=0; set -- --transform ./transform
  case $mode in plain) set -- ;; on) enabled=1 ;; auto) enabled=1; schedule=1 ;; hand) hand=1; set -- ;; direct) hand=1 ;; esac
  AS_SIMD_SUM_UNROLL=$schedule AS_SIMD_HORIZONTAL_SUM=$enabled node_modules/.bin/asc corpora/horizontal-sum/index.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/$mode.wasm" -t "$out/$mode.wat"
done
for mode in plain auto; do
  set --
  if [ "$mode" = auto ]; then set -- --transform ./transform; fi
  AS_SIMD_HORIZONTAL_SUM=1 AS_SIMD_SUM_UNROLL=1 node_modules/.bin/asc corpora/horizontal-sum/live.ts --config none --enable simd -O3 "$@" -o "$out/live-$mode.wasm"
done
node corpora/horizontal-sum/check.mjs
for mode in plain auto hand direct; do
  hand=0; set --
  case $mode in auto) set -- --transform ./transform ;; hand) hand=1 ;; direct) hand=1; set -- --transform ./transform ;; esac
  AS_SIMD_HORIZONTAL_SUM=1 AS_SIMD_SUM_UNROLL=1 node_modules/.bin/asc corpora/horizontal-sum/lanes.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/lanes-$mode.wasm" -t "$out/lanes-$mode.wat"
done
node corpora/horizontal-sum/lanes.mjs
for source in index lanes; do
  AS_SIMD_TARGET=x64 node_modules/.bin/asc "corpora/horizontal-sum/$source.ts" --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/default-$source.wasm"
done
cmp "$out/default-index.wasm" "$out/auto.wasm"
cmp "$out/default-lanes.wasm" "$out/lanes-auto.wasm"
for mode in off plain auto hand direct; do
  hand=0; enabled=0; set -- --transform ./transform
  case $mode in plain) set -- ;; auto) enabled=1 ;; hand) hand=1; set -- ;; direct) hand=1 ;; esac
  AS_SIMD_HORIZONTAL_SUM=$enabled node_modules/.bin/asc corpora/horizontal-sum/scene.ts --config none --enable simd -O3 --use HAND=$hand "$@" -o "$out/scene-$mode.wasm"
done
for mode in off plain hand direct; do
  node corpora/horizontal-sum/scene.mjs "$out/scene-$mode.wasm" "$out/scene-auto.wasm" ../json-as/assembly/__benches__/payloads/canada.min.json --verify
done

AS_SIMD_TARGET=x64 node_modules/.bin/asc corpora/horizontal-sum/scene.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/x64-scene.wasm"
cmp "$out/x64-scene.wasm" "$out/scene-auto.wasm"
node_modules/.bin/asc corpora/horizontal-sum/scene.ts --config none --enable simd -O3 --use HAND=0 --transform ./transform -o "$out/portable-scene.wasm"
cmp "$out/portable-scene.wasm" "$out/scene-auto.wasm"
node_modules/.bin/asc corpora/horizontal-sum/scene.ts --config none -O3 --use HAND=0 --exportRuntime --transform ./transform -o "$out/fallback-scene.wasm" -t "$out/fallback-scene.wat"
node corpora/horizontal-sum/scene.mjs "$out/fallback-scene.wasm" "$out/scene-auto.wasm" ../json-as/assembly/__benches__/payloads/canada.min.json --verify
