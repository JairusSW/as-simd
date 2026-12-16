#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, measure or verify}
arch=${2:?arm64 or x64}
out=build/sqrt-compare/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|modules)
    node corpora/sqrt-compare/check-rule.mjs
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        set -- --transform ./transform
        hand=0
        test_roots=0
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto) test_roots=1 ;;
        esac
        AS_SIMD_SQRT_COMPARISONS="$test_roots" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/sqrt-compare/index.ts --config none --enable simd --exportRuntime \
          --use "HAND=$hand" -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate "$dir/$profile.wasm"
      done
      rg -q '\bf(32x4|64x2)\.sqrt\b' "$dir/plain.wat"
      if rg -q '\bf(32x4|64x2)\.sqrt\b' "$dir/auto.wat"; then
        echo "$dir/auto.wasm retained a square root" >&2
        exit 1
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    for profile in plain auto; do
      set --
      if [ "$profile" = auto ]; then set -- --transform ./transform; fi
      AS_SIMD_SQRT_COMPARISONS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
        node_modules/.bin/asc corpora/sqrt-compare/scalar.ts --config none --disable simd --exportRuntime \
        -O3 "$@" -o "$out/scalar-$profile.wasm" -t "$out/scalar-$profile.wat"
    done
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/scalar-auto.wasm"
    if rg -q '\bf(32|64)\.sqrt\b' "$out/scalar-auto.wat"; then
      echo "The scalar-only build retained a square root" >&2
      exit 1
    fi
    node corpora/check.mjs "$out/scalar-plain.wasm" "$out/scalar-auto.wasm"
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = new Uint8Array(65536);
const floats = new DataView(bytes.buffer);
let state = 0x793ed4c1;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 0x100000000;
}
for (let offset = 0; offset < bytes.length; offset += 8) {
  floats.setFloat64(offset, 10 * next() - 2, true);
  floats.setFloat32(offset, 4 * next() - 2, true);
}
writeFileSync(process.argv[2], bytes);
JS
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    sh corpora/measure-paired-streams.sh "$out" sqrt-gates "$revision" auto
    ;;
  verify)
    unset AS_SIMD_SQRT_COMPARISONS
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        corpora/sqrt-compare/index.ts --config none --enable simd --exportRuntime \
        --use HAND=0 -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/auto.wasm" "$dir/default.wasm"
    done
    for simd in enable disable; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 node_modules/.bin/asc \
        corpora/sqrt-compare/scalar.ts --config none "--$simd" simd --exportRuntime \
        -O3 --transform ./transform -t "$out/scalar-default-$simd.wat"
      rg -q '\bf32\.sqrt\b' "$out/scalar-default-$simd.wat"
      rg -q '\bf64\.sqrt\b' "$out/scalar-default-$simd.wat"
    done
    ;;
  *) exit 2 ;;
esac
