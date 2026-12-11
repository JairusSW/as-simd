#!/bin/sh
set -eu
export AS_SIMD_UTF8_DIRTY_BLOCKS=0
export AS_SIMD_BYTE_LANE_SHIFTS=0
cd "$(dirname "$0")/../.."
arch=${1:?pass x64 or arm64}
case "$arch" in x64|arm64) ;; *) exit 2;; esac
suite=${2:-all}
dir="build/text-masks/$arch"
json=build/corpora/json-window
payloads="$json/upstream/assembly/__benches__/payloads"
asc=node_modules/.bin/asc
mkdir -p "$dir"

if [ "$suite" != json ]; then
  utf=build/text-masks/utf-source
  mkdir -p "$utf"
  git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
    tar -x -C "$utf"
  cp corpora/utf-as/validator/public-entry.ts "$utf/entry.ts"
  engines="v8 jsc"
  if [ "$arch" = x64 ]; then engines="$engines wago"; fi
  for engine in $engines; do
    for mode in control boolean; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS=1 \
        AS_SIMD_FAST_SIGN_TESTS="$mode" "$asc" "$utf/entry.ts" --config none --enable simd \
        -O3 --transform ./transform -o "$dir/utf-$engine-$mode.wasm"
    done
    node corpora/utf-as/validator/run.mjs "$dir" "$payloads" check \
      "utf-$engine-control" "utf-$engine-boolean"
  done
fi

if [ "$suite" != utf ]; then
  for name in canada citm_catalog twitter; do
    for mode in control predicate lazy; do
      JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 AS_SIMD_TARGET="$arch" \
        AS_SIMD_GROUP_SCANS=1 AS_SIMD_WINDOW_SCAN_GROUPS=1 AS_SIMD_WINDOW_SCAN_PREFIX=4 \
        AS_SIMD_FAST_SIGN_TESTS="$mode" "$asc" "$json/models/$name.ts" --config none --enable simd \
        -O3 --exportRuntime --transform "./$json/upstream/transform" --transform ./transform \
        -o "$dir/$name-$mode.wasm"
      if [ "$mode" != control ]; then
        node corpora/json-as/models.mjs "$dir/$name-control.wasm" "$dir/$name-$mode.wasm" \
          "$payloads/$name.min.json" --schema="$json/models/$name.schema.json" --verify
      fi
    done
  done
fi
