#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify or measure}
arch=${2:?arm64 or x64}
out=build/mixed-seeds/$arch
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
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
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MIXED_TWO_LOADS=1 AS_SIMD_ARM_SCHEDULE=mixed \
        AS_SIMD_MIXED_WORD_MEMORY=both AS_SIMD_MIXED_WORD_INPUTS=0 AS_SIMD_MIXED_WORD_SEED="$fusion" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/mixed-seeds/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/mixed-seeds/check.mjs "$dir"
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
test "$action" = measure
exec sh corpora/measure-paired-streams.sh "$out" mixed-seeds "$revision" auto
