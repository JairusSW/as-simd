#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/four-input-logic/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  fast=0
  if [ "$arch" = arm64 ]; then fast=1; fi
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand auto; do
      source=index
      fusion=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        auto) fusion=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_TERNARY_LOGIC=1 \
        AS_SIMD_FOUR_INPUT_LOGIC="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/four-input-logic/$source.ts" --config none --enable simd \
          --use "FAST_SELECT=$fast" --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/four-input-logic/check.mjs "$dir" "$fast"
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
  fast=0
  if [ "$arch" = arm64 ]; then fast=1; fi
  unset AS_SIMD_FOUR_INPUT_LOGIC
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=control
    if [ "$engine" = wago ]; then expected=auto; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_TERNARY_LOGIC=1 WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/four-input-logic/index.ts --config none --enable simd \
        --use "FAST_SELECT=$fast" --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    cmp "$dir/selected.wasm" "$dir/$expected.wasm"
  done
  exit
fi
test "$action" = measure
export AS_SIMD_INPUT_SPANS=4
exec sh corpora/measure-paired-streams.sh "$out" four-input-logic "$revision" auto
