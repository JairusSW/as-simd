#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_MASK_TESTS_DIR:-build/selected-mask-tests}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?expected build, runner, measure or check}" in
  build)
    arch=${2:?arm64 or x64}
    mkdir -p "$root"
    compile() {
      node_modules/.bin/asc corpora/selected-mask-tests/streams.ts --config none --runtime incremental --enable simd -O3 --exportRuntime "$@"
    }
    compile -o "$root/plain.wasm"
    compile --use HAND=1 -o "$root/hand.wasm"
    for engine in v8 jsc wago; do (
      out="$root/$engine"
      mkdir -p "$out"
      cp "$root/plain.wasm" "$root/hand.wasm" "$out/"
      export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
      export AS_SIMD_SELECTED_MASK_TESTS=0
      compile --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
      export AS_SIMD_SELECTED_MASK_TESTS=1
      compile --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
      unset AS_SIMD_SELECTED_MASK_TESTS
      compile --transform ./transform -o "$out/default.wasm" -t "$out/default.wat"
    ); done
    node --input-type=module - "$root/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 12219;
const bytes = Buffer.alloc(1 << 20);
for (let i = 0; i < bytes.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  bytes[i] = (i & 63) === 39 ? 254 : (i & 63) < 24 ? 255 : seed >>> 24;
}
writeFileSync(process.argv[2], bytes);
JS
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go "$revision" ;;
  measure) AS_SIMD_PAIRED_BASELINES="plain control hand" sh corpora/measure-paired-streams.sh "$root" selected-mask-tests "$revision" auto ;;
  check) node corpora/selected-mask-tests/check.mjs "$root" "${2:?arm64 or x64}" ;;
  *) exit 2 ;;
esac
