#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, modules, measure or verify}
arch=${2:?arm64 or x64}
corpus=${3:-div-compare}
case "$corpus" in
  div-compare) suite=div-gates ;;
  affine-compare) suite=affine-gates ;;
  *) exit 2 ;;
esac
out=build/$corpus/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|modules)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        set -- --transform ./transform
        hand=0
        divisions=0
        affine=0
        if [ "$corpus" = affine-compare ]; then divisions=1; fi
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto)
            divisions=1
            if [ "$corpus" = affine-compare ]; then affine=1; fi
            ;;
        esac
        AS_SIMD_DIV_COMPARISONS="$divisions" AS_SIMD_AFFINE_COMPARISONS="$affine" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "corpora/$corpus/index.ts" --config none --enable simd --exportRuntime \
          --use "HAND=$hand" -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate "$dir/$profile.wasm"
      done
      if [ "$corpus" = affine-compare ]; then
        expensive='\bf(32x4|64x2)\.(div|sqrt)\b'
      else
        expensive='\bf(32x4|64x2)\.div\b'
      fi
      rg -q "$expensive" "$dir/plain.wat"
      if rg -q "$expensive" "$dir/auto.wat"; then
        echo "$dir/auto.wasm retained a division or square root" >&2
        exit 1
      fi
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      if [ "$corpus" = affine-compare ]; then
        node corpora/affine-compare/check-boundaries.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      fi
    done
    if [ "$corpus" = div-compare ]; then
      for profile in plain auto; do
        set --
        if [ "$profile" = auto ]; then set -- --transform ./transform; fi
        AS_SIMD_DIV_COMPARISONS=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 \
          node_modules/.bin/asc corpora/div-compare/scalar.ts --config none --disable simd --exportRuntime \
          -O3 "$@" -o "$out/scalar-$profile.wasm" -t "$out/scalar-$profile.wat"
      done
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/scalar-auto.wasm"
      if rg -q '\bf(32|64)\.div\b' "$out/scalar-auto.wat"; then
        echo 'The scalar-only build retained a division' >&2
        exit 1
      fi
      node corpora/check.mjs "$out/scalar-plain.wasm" "$out/scalar-auto.wasm"
    fi
    node --input-type=module - "$out/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const bytes = new Uint8Array(65536);
const view = new DataView(bytes.buffer);
let state = 0x2c1b3c6d;
function next() {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state / 0x100000000;
}
for (let offset = 0; offset < bytes.length; offset += 16) {
  view.setFloat32(offset, next() * 8 - 4, true);
  view.setFloat32(offset + 4, next() * 8 - 4, true);
  view.setFloat64(offset + 8, next() * 1400 - 200, true);
}
writeFileSync(process.argv[2], bytes);
JS
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
    ;;
  verify)
    unset AS_SIMD_DIV_COMPARISONS
    unset AS_SIMD_AFFINE_COMPARISONS
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      measured=auto
      if [ "$corpus/$arch/$engine" = affine-compare/arm64/jsc ]; then measured=control; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
        "corpora/$corpus/index.ts" --config none --enable simd --exportRuntime \
        --use HAND=0 -O3 --transform ./transform -o "$dir/default.wasm"
      cmp "$dir/$measured.wasm" "$dir/default.wasm"
    done
    if [ "$corpus" = affine-compare ]; then exit; fi
    for simd in enable disable; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 node_modules/.bin/asc \
        corpora/div-compare/scalar.ts --config none "--$simd" simd --exportRuntime \
        -O3 --transform ./transform -t "$out/scalar-default-$simd.wat"
      rg -q '\bf32\.div\b' "$out/scalar-default-$simd.wat"
      rg -q '\bf64\.div\b' "$out/scalar-default-$simd.wat"
    done
    ;;
  *) exit 2 ;;
esac
