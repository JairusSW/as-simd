#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build or measure}
suite=quarter-swar
pipeline=${AS_SIMD_QUARTER_PIPELINE:-0}
if [ "$pipeline" = 1 ]; then suite=quarter-pipeline; fi
x64pipeline=0
if [ "$arch:$pipeline" = x64:1 ]; then
  suite=quarter-x64-pipeline
  x64pipeline=1
fi
root=${AS_SIMD_QUARTER_ROOT:-build/$suite}
bias=${AS_SIMD_QUARTER_BIAS:-2}
signed=${AS_SIMD_QUARTER_SIGNED:-0}
case "$bias:$signed" in [0123]:[01]) ;; *) exit 2 ;; esac
case "$action" in
  build)
    src=corpora/widened-arithmetic/quarter-swar.ts
    mkdir -p "$root/$arch"
    if [ "$bias:$signed" != 2:0 ]; then
      if [ "$bias" = 0 ]; then
        sed -E 's/i(16x8|32x4)\.add\((lo|hi), i(16x8|32x4)\.splat\(2\)\)/\2/g;
                s/i16x8\.add\(i16x8\.splat\(2\), hi\)/hi/g' \
          "$src" > "$root/$arch/interpolation.ts"
      else
        sed "s/splat(2)/splat($bias)/g" "$src" > "$root/$arch/interpolation.ts"
      fi
      if [ "$signed" = 1 ]; then
        sed 's/_u(/_s(/g' "$root/$arch/interpolation.ts" > "$root/$arch/signed.ts"
        src="$root/$arch/signed.ts"
      else
        src="$root/$arch/interpolation.ts"
      fi
    fi
    for engine in ${AS_SIMD_QUARTER_ENGINES:-v8 jsc wago}; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      profiles="plain native polyfill control hand auto multiply"
      if [ "$pipeline" = 1 ]; then profiles="plain native simd mixed2 mixed4"; fi
      if [ "$x64pipeline" = 1 ]; then profiles="$profiles previous"; fi
      for profile in $profiles; do
        source="$src"
        simd=--disable
        optimize=1
        fold=0
        weighted=1
        schedule=0
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          native) simd=--enable ;;
          previous) simd=--enable; weighted=0 ;;
          simd|mixed2|mixed4) simd=--enable; schedule=$profile ;;
          polyfill) optimize=0 ;;
          hand) source=corpora/widened-arithmetic/quarter-swar-hand.ts
            set -- --use "BLEND_BIAS=$bias" --use "BLEND_SIGNED=$signed" ;;
          auto) fold=1 ;;
          multiply) fold=multiply ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_WEIGHTED_AVERAGE="$weighted" AS_SIMD_WORD_WEIGHTED_AVERAGE="$fold" AS_SIMD_AVERAGE_PIPELINE="$schedule" \
          node_modules/.bin/asc "$source" --config none "$simd" simd -O3 --exportRuntime "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      grep -q -F 'i8x16.avgr_u' "$dir/native.wat"
      grep -q -F 'i16x8.avgr_u' "$dir/native.wat"
      if [ "$pipeline" = 1 ]; then
        for profile in simd mixed2 mixed4; do
          test "$(grep -c 'loop .*as-simd-mixed-pipeline' "$dir/$profile.wat")" -eq 2
          if [ "$profile" != simd ]; then grep -q -F 'i64.store' "$dir/$profile.wat"; fi
        done
        (
          unset AS_SIMD_AVERAGE_PIPELINE AS_SIMD_WEIGHTED_AVERAGE
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "$src" --config none --enable simd \
            --transform ./transform -O3 --exportRuntime -o "$dir/selected.wasm"
          selected=native
          if [ "$arch:$engine:$signed:$bias" = arm64:v8:1:2 ]; then selected=simd; fi
          if [ "$x64pipeline" = 1 ] && [ "$bias" != 2 ]; then selected=previous; fi
          cmp "$dir/selected.wasm" "$dir/$selected.wasm"
        )
        AS_SIMD_QUARTER_BIAS="$bias" AS_SIMD_QUARTER_SIGNED="$signed" \
          node corpora/widened-arithmetic/check-weighted-average.mjs "$dir"/*.wasm
        node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/native.wasm" \
          "$dir/simd.wasm" "$dir/mixed2.wasm" "$dir/mixed4.wasm"
        continue
      fi
      (
        unset AS_SIMD_WORD_WEIGHTED_AVERAGE AS_SIMD_WEIGHTED_AVERAGE AS_SIMD_AVERAGE_PIPELINE
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$src" --config none --disable simd \
          --transform ./transform -O3 --exportRuntime -o "$dir/default.wasm"
        if [ "$arch" = arm64 ]; then
          cmp "$dir/default.wasm" "$dir/auto.wasm"
          # The interpolation-only comparison predates the separate tile schedule.
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_AVERAGE_PIPELINE=0 \
            node_modules/.bin/asc "$src" --config none --enable simd \
            --transform ./transform -O3 --exportRuntime -o "$dir/native-default.wasm"
          cmp "$dir/native-default.wasm" "$dir/native.wasm"
        else
          cmp "$dir/default.wasm" "$dir/control.wasm"
        fi
      )
      AS_SIMD_QUARTER_BIAS="$bias" AS_SIMD_QUARTER_SIGNED="$signed" \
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
    if [ "$pipeline" = 1 ] || [ "$bias:$signed" != 2:0 ]; then exit 0; fi
    # The two halves must weight the same input and use the same rounding.
    sed 's/extend_high_i8x16_u(a)/extend_high_i8x16_u(b)/;s/extend_high_i16x8_u(a)/extend_high_i16x8_u(b)/;
         s/extend_high_i8x16_u(b));/extend_high_i8x16_u(a));/;s/extend_high_i16x8_u(b),/extend_high_i16x8_u(a),/' \
      corpora/widened-arithmetic/quarter-swar.ts > "$root/$arch/reversed.ts"
    sed '/shr_u(i16x8.add(i16x8.splat(2), hi)/s/splat(2)/splat(1)/;
         /shr_u(i32x4.add(hi, i32x4.splat(2))/s/splat(2)/splat(1)/' \
      corpora/widened-arithmetic/quarter-swar.ts > "$root/$arch/mixed-bias.ts"
    for control in reversed mixed-bias; do
      for feature in enable disable; do
        for fold in 0 1; do
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WEIGHTED_AVERAGE="$fold" AS_SIMD_WORD_WEIGHTED_AVERAGE="$fold" \
            node_modules/.bin/asc "$root/$arch/$control.ts" --config none "--$feature" simd \
            --transform ./transform -O3 -o "$root/$arch/$control-$feature-$fold.wasm"
        done
        cmp "$root/$arch/$control-$feature-0.wasm" "$root/$arch/$control-$feature-1.wasm"
      done
    done
    ;;
  measure)
    qualify=${AS_SIMD_QUARTER_QUALIFY_V8:-0}
    runtimes="node bun"
    if [ "$qualify" = 1 ]; then
      test "$pipeline:$signed:$bias" = 1:1:2
      runtimes=node
      export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
    elif [ "$x64pipeline" = 1 ]; then
      export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
    else
      export AS_SIMD_BUFFER_PHASE=0
    fi
    input=${3:?payload}
    wago=${4:-}
    if [ "$qualify" != 1 ]; then : "${wago:?Wago stream runner}"; fi
    results="$root/results/$arch"
    if [ "$qualify" = 1 ] || [ "$x64pipeline" = 1 ]; then results="$results/phase-$AS_SIMD_BUFFER_PHASE"; fi
    mkdir -p "$results"
    sizes="65536 1048576"
    if [ "$x64pipeline" = 1 ]; then sizes="1024 $sizes"; fi
    for size in $sizes; do
      for order in forward reverse; do
        for runtime in $runtimes; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          pairs="plain polyfill control hand native multiply"
          if [ "$pipeline" = 1 ]; then pairs="native simd mixed2 mixed4"; fi
          if [ "$x64pipeline" = 1 ]; then pairs="$pairs previous plain-tile previous-tile"; fi
          if [ "$qualify" = 1 ]; then pairs="plain-selected native-selected"; fi
          for pair in $pairs; do
            case "$pair" in
              native) set -- plain native ;;
              multiply) set -- auto multiply ;;
              simd) set -- native simd ;;
              mixed2|mixed4) set -- simd "$pair" ;;
              previous) set -- previous native ;;
              plain-tile) set -- plain simd ;;
              previous-tile) set -- previous simd ;;
              plain-selected) set -- plain selected ;;
              native-selected) set -- native selected ;;
              *) set -- "$pair" auto ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$engine-$pair-$order-$size.jsonl"
          done
        done
        if [ "$qualify" != 1 ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
            227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/wago-$order-$size.jsonl"
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
