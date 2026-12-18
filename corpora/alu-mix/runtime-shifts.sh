#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${2:?arm64 or x64}
out=build/runtime-qword-shifts/$arch
portable=${AS_SIMD_RUNTIME_SHIFT_PORTABLE:-0}
if [ "$portable" = 1 ]; then out=build/runtime-qword-shifts-portable/$arch; fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
compile() (
  engine=$1
  shift
  if [ "$portable" = 1 ]; then
    unset AS_SIMD_TARGET AS_SIMD_ENGINE
  else
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
  fi
  node_modules/.bin/asc corpora/alu-mix/runtime-shifts.ts --config none --enable simd --exportRuntime -O3 "$@"
)
case "${1:?build, verify, measure, or report}" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand mixed gp; do
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
        esac
        AS_SIMD_MIXED_RUNTIME_SHIFTS="$profile" compile "$engine" --use "HAND=$hand" "$@" -o "$dir/$profile.wasm"
        wasm-tools validate "$dir/$profile.wasm"
      done
      node corpora/alu-mix/check-runtime-shifts.mjs "$dir/"*.wasm
    done
    if [ "$portable" = 1 ]; then
      cmp "$out/v8/mixed.wasm" "$out/jsc/mixed.wasm"
      cmp "$out/v8/mixed.wasm" "$out/wago/mixed.wasm"
    fi
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let state = 0x7513a4e9;
writeFileSync(process.argv[2], Uint8Array.from({ length: 65536 }, () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
}));
JS
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  verify)
    unset AS_SIMD_MIXED_RUNTIME_SHIFTS
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      selected=mixed
      if [ "$portable" != 1 ] && { [ "$arch" = arm64 ] || [ "$engine" = jsc ]; }; then selected=gp; fi
      compile "$engine" --use HAND=0 --transform ./transform -o "$dir/default.wasm"
      wasm-tools validate "$dir/default.wasm"
      cmp "$dir/$selected.wasm" "$dir/default.wasm"
      node corpora/alu-mix/check-runtime-shifts.mjs "$dir/plain.wasm" "$dir/mixed.wasm" "$dir/gp.wasm" "$dir/default.wasm"
    done
    ;;
  measure)
    export AS_SIMD_BYTE_THRESHOLD=19 AS_SIMD_PAIRED_BASELINES="plain control hand"
    sh corpora/measure-paired-streams.sh "$out" runtime-qword-shifts "$revision" mixed gp
    ;;
  report) node corpora/alu-mix/report-runtime-shifts.mjs "$out/results" "$out" ;;
  *) exit 2 ;;
esac
