#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure or verify}
arch=${2:?arm64 or x64}
out=build/box-sums/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain hand 1 2 4 4-index; do
        set -- --transform ./transform
        hand=0
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
        esac
        AS_SIMD_NATIVE_BOX_SUM="$profile" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/box-sums/index.ts --config none --enable simd --exportRuntime --use "HAND=$hand" \
          -O3 "$@" -o "$dir/$profile.wasm"
        wasm-tools validate "$dir/$profile.wasm"
      done
      node corpora/box-sums/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/1.wasm" "$dir/2.wasm" "$dir/4.wasm" "$dir/4-index.wasm"
    done
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let state = 0x7513a4e9;
const input = Uint8Array.from({ length: 65536 }, () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
});
writeFileSync(process.argv[2], input);
JS
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export AS_SIMD_INPUT_SPANS=4 AS_SIMD_PAIRED_BASELINES="plain hand"
    sh corpora/measure-paired-streams.sh "$out" box-sums "$revision" 1 2 4 4-index
    ;;
  verify)
    unset AS_SIMD_NATIVE_BOX_SUM AS_SIMD_NATIVE_WINDOWS
    result=0
    for engine in v8 jsc wago; do
      case "$arch-$engine" in
        arm64-*) selected=4-index ;;
        x64-jsc) selected=2 ;;
        x64-v8|x64-wago) selected=4 ;;
        *) exit 2 ;;
      esac
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/box-sums/index.ts --config none --enable simd --exportRuntime --use HAND=0 \
        -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$selected.wasm" "$dir/default.wasm" || result=1
      node corpora/box-sums/check.mjs "$dir/plain.wasm" "$dir/default.wasm"
    done
    exit "$result"
    ;;
  *) exit 2 ;;
esac
