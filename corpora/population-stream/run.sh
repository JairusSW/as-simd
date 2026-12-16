#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/population-stream/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand simd gp mixed; do
      source=index
      mode=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        simd|gp|mixed) mode=$profile ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_POPULATION_STREAM="$mode" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/population-stream/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/population-stream/check.mjs "$dir"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x724231d9;
const fixture = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], fixture);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-profile ]; then
  unset AS_SIMD_POPULATION_STREAM
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=gp
    if [ "$arch" = arm64 ]; then
      expected=simd
      if [ "$engine" = wago ]; then expected=arm64-wago; fi
    elif [ "$engine" = v8 ]; then
      expected=x64-v8
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/population-stream/index.ts --config none --enable simd \
        --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    if [ "$expected" = simd ] || [ "$expected" = gp ]; then cmp "$dir/selected.wasm" "$dir/$expected.wasm"; fi
    node corpora/population-stream/check.mjs "$dir" "$expected"
  done
  exit
fi
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" population-stream "$revision" simd gp mixed
