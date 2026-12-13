#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build or measure}
suite=quarter-swar
root=build/$suite
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain native polyfill control hand auto multiply; do
        src=corpora/widened-arithmetic/quarter-swar.ts
        simd=--disable
        optimize=1
        fold=0
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          native) simd=--enable ;;
          polyfill) optimize=0 ;;
          hand) src=corpora/widened-arithmetic/quarter-swar-hand.ts; set -- ;;
          auto) fold=1 ;;
          multiply) fold=multiply ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_WEIGHTED_AVERAGE=1 AS_SIMD_WORD_WEIGHTED_AVERAGE="$fold" \
          node_modules/.bin/asc "$src" --config none "$simd" simd -O3 --exportRuntime "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      rg -q -F 'i8x16.avgr_u' "$dir/native.wat"
      rg -q -F 'i16x8.avgr_u' "$dir/native.wat"
      (
        unset AS_SIMD_WORD_WEIGHTED_AVERAGE
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/widened-arithmetic/quarter-swar.ts --config none --disable simd \
          --transform ./transform -O3 --exportRuntime -o "$dir/default.wasm"
        if [ "$arch" = arm64 ]; then
          cmp "$dir/default.wasm" "$dir/auto.wasm"
        else
          cmp "$dir/default.wasm" "$dir/control.wasm"
        fi
      )
      node corpora/widened-arithmetic/check-weighted-average.mjs "$dir"/*.wasm
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/native.wasm" \
        "$dir/hand.wasm" "$dir/auto.wasm" "$dir/multiply.wasm"
      node --input-type=module - "$dir" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = process.argv[2];
const control = readFileSync(`${dir}/control.wasm`);
for (const mode of ["auto", "multiply"]) {
  assert.notDeepEqual(readFileSync(`${dir}/${mode}.wasm`), control);
  const wat = readFileSync(`${dir}/${mode}.wat`, "utf8");
  for (const name of ["lumaBlendQuarter", "lumaBlendQuarter16"]) {
    const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
    assert.ok(body, name);
    assert.doesNotMatch(body, /call [^\n]*(__new|V128Fallback)/, name);
  }
}
JS
    done
    # Changing the high half to weight the other frame is a different map.
    sed 's/extend_high_i8x16_u(a)/extend_high_i8x16_u(b)/;s/extend_high_i16x8_u(a)/extend_high_i16x8_u(b)/;
         s/extend_high_i8x16_u(b));/extend_high_i8x16_u(a));/;s/extend_high_i16x8_u(b),/extend_high_i16x8_u(a),/' \
      corpora/widened-arithmetic/quarter-swar.ts > "$root/$arch/reversed.ts"
    for fold in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_WEIGHTED_AVERAGE="$fold" \
        node_modules/.bin/asc "$root/$arch/reversed.ts" --config none --disable simd \
        --transform ./transform -O3 -o "$root/$arch/reversed-$fold.wasm"
    done
    cmp "$root/$arch/reversed-0.wasm" "$root/$arch/reversed-1.wasm"
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for pair in plain polyfill control hand native multiply; do
            case "$pair" in
              native) set -- plain native ;;
              multiply) set -- auto multiply ;;
              *) set -- "$pair" auto ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$engine-$pair-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
