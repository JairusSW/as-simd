#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_MASK_TESTS_DIR:-build/selected-mask-tests}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${1:?expected build, build-swar, build-predicates, runner, measure, measure-swar, measure-predicates or check}" in
  build|build-swar|build-predicates)
    arch=${2:?arm64 or x64}
    source=corpora/selected-mask-tests/streams.ts
    if [ "$1" = build-predicates ]; then source=corpora/selected-mask-tests/predicates.ts; fi
    mkdir -p "$root"
    compile() {
      feature=$1
      shift
      node_modules/.bin/asc "$source" --config none --runtime incremental "$feature" simd -O3 --exportRuntime "$@"
    }
    compile --enable -o "$root/plain.wasm"
    if [ "$1" = build-swar ]; then
      (
        export AS_SIMD_OPTIMIZE=0
        compile --disable --transform ./transform -o "$root/polyfill.wasm"
      )
    elif [ "$1" = build-predicates ]; then
      (source=corpora/selected-mask-tests/predicates-hand.ts; compile --disable -o "$root/hand.wasm")
    else
      compile --enable --use HAND=1 -o "$root/hand.wasm"
    fi
    for engine in v8 jsc wago; do (
      out="$root/$engine"
      mkdir -p "$out"
      cp "$root/plain.wasm" "$out/"
      export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
      if [ "$1" = build-swar ]; then
        cp "$root/polyfill.wasm" "$out/"
        export AS_SIMD_WORD_SELECTED_MASK_TESTS=0
        compile --disable --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
        export AS_SIMD_WORD_SELECTED_MASK_TESTS=1
        compile --disable --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
        unset AS_SIMD_WORD_SELECTED_MASK_TESTS
        compile --disable --transform ./transform -o "$out/default.wasm" -t "$out/default.wat"
      elif [ "$1" = build-predicates ]; then
        cp "$root/hand.wasm" "$out/"
        export AS_SIMD_WORD_MASK_PREDICATES=0
        compile --disable --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
        unset AS_SIMD_WORD_MASK_PREDICATES
        compile --disable --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
      else
        cp "$root/hand.wasm" "$out/"
        export AS_SIMD_SELECTED_MASK_TESTS=0
        compile --enable --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
        export AS_SIMD_SELECTED_MASK_TESTS=1
        compile --enable --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
        unset AS_SIMD_SELECTED_MASK_TESTS
        compile --enable --transform ./transform -o "$out/default.wasm" -t "$out/default.wat"
      fi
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
  measure-swar) AS_SIMD_PAIRED_BASELINES="plain polyfill control" sh corpora/measure-paired-streams.sh "$root" selected-mask-tests-swar "$revision" auto ;;
  measure-predicates) AS_SIMD_PAIRED_BASELINES="plain control hand" sh corpora/measure-paired-streams.sh "$root" selected-mask-predicates "$revision" auto ;;
  check) node corpora/selected-mask-tests/check.mjs "$root" "${2:?arm64 or x64}" "${3:-native}" ;;
  *) exit 2 ;;
esac
