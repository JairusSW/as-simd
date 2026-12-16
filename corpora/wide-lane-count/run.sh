#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/wide-lane-count/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in plain control hand lanes packed; do
      source=index
      mode=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        lanes|packed) mode=$profile ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WIDE_LANE_BATCH="$mode" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/wide-lane-count/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
    done
    node corpora/wide-lane-count/check.mjs "$dir"
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
const data = new Uint8Array(65536);
let state = 0x879e024a;
for (let i = 0; i < data.length; i++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  data[i] = i % 4 === 3 ? 0x3f | (state & 0x80) : state;
}
writeFileSync(process.argv[2], data);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-profile ]; then
  unset AS_SIMD_WIDE_LANE_BATCH
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/wide-lane-count/index.ts --config none --enable simd \
        --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    node corpora/wide-lane-count/verify-profile.mjs "$arch" "$engine" "$dir"
  done
  exit
fi
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" wide-lane-count "$revision" lanes packed
