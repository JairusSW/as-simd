#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build or measure}
rolling=${AS_SIMD_BOX_ROLLING:-0}
qualify=${AS_SIMD_BOX_QUALIFY:-0}
minimum=64
if [ "$qualify" = 1 ]; then minimum=4096; fi
suite=box-average
if [ "$rolling" = 1 ]; then suite=box-rolling; fi
x64rolling=0
if [ "$arch:$rolling" = x64:1 ]; then
  x64rolling=1
  suite=box-rolling-x64
fi
root=${AS_SIMD_BOX_ROOT:-build/$suite}
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      modes="plain simd word mixed control auto"
      if [ "$rolling" = 1 ]; then modes="plain simd auto roll2 roll4"; fi
      if [ "$x64rolling" = 1 ]; then modes="$modes baseline"; fi
      for mode in $modes; do
        feature=--enable
        fold=0
        window=0
        set --
        case "$mode" in
          plain) schedule=0 ;;
          simd) schedule=1 ;;
          word) schedule=2; feature=--disable ;;
          mixed) schedule=3 ;;
          control|baseline) schedule=0; set -- --transform ./transform ;;
          auto) schedule=0; fold=1; set -- --transform ./transform ;;
          roll2|roll4) schedule=0; fold=1; window=${mode#roll}; set -- --transform ./transform ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BOX_AVERAGE="$fold" AS_SIMD_BOX_WINDOWS="$window" \
          AS_SIMD_BOX_WINDOWS_MIN_BLOCKS="$minimum" \
          node_modules/.bin/asc corpora/widened-arithmetic/box-average.ts --config none "$feature" simd \
          -O3 --exportRuntime --use BOX_SCHEDULE="$schedule" "$@" \
          -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
      done
      grep -q 'i8x16.avgr_u' "$dir/auto.wat"
      grep -q 'i16x8.avgr_u' "$dir/auto.wat"
      if [ "$rolling" = 1 ]; then
        for mode in roll2 roll4; do
          node --input-type=module - "$dir/$mode.wat" "${mode#roll}" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const [file, width] = process.argv.slice(2);
const wat = readFileSync(file, "utf8");
const loops = [...wat.matchAll(/^( +)loop [^\n]+-as-simd-box-rows\n([\s\S]*?)^\1end$/gm)];
assert.equal(loops.length, 2, file);
for (const [, , body] of loops)
  assert.equal([...body.matchAll(/\bv128\.load\b/g)].length, 2 * Number(width), file);
JS
        done
        if [ "$qualify" = 1 ]; then
          (
            unset AS_SIMD_BOX_WINDOWS AS_SIMD_BOX_WINDOWS_MIN_BLOCKS AS_SIMD_BOX_AVERAGE
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc corpora/widened-arithmetic/box-average.ts --config none --enable simd \
              -O3 --exportRuntime --use BOX_SCHEDULE=0 --transform ./transform -o "$dir/default.wasm"
            selected=auto
            if [ "$arch" = arm64 ] && [ "$engine" != jsc ]; then selected=roll4; fi
            if [ "$x64rolling" = 1 ]; then
              case "$engine" in
                v8) selected=roll2 ;;
                wago) selected=roll4 ;;
              esac
            fi
            cmp "$dir/default.wasm" "$dir/$selected.wasm"
          )
        fi
        node corpora/widened-arithmetic/check-box-average.mjs "$dir"/*.wasm
        continue
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/word.wasm"
      (
        fold=0
        if [ "$arch" = arm64 ]; then fold=1; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          AS_SIMD_BOX_AVERAGE="$fold" AS_SIMD_BOX_WINDOWS=0 \
          node_modules/.bin/asc corpora/widened-arithmetic/box-average.ts --config none --enable simd \
          -O3 --exportRuntime --use BOX_SCHEDULE=0 --transform ./transform -o "$dir/default.wasm"
        if [ "$arch" = arm64 ]; then
          cmp "$dir/default.wasm" "$dir/auto.wasm"
        else
          cmp "$dir/default.wasm" "$dir/control.wasm"
        fi
      )
      node corpora/widened-arithmetic/check-box-average.mjs "$dir"/*.wasm
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results/$arch"
    if [ "$rolling" = 1 ]; then
      export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
      results="$results/phase-$AS_SIMD_BUFFER_PHASE"
    else
      export AS_SIMD_BUFFER_PHASE=0
    fi
    mkdir -p "$results"
    node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()));' \
      > "$results/host.json"
    sizes="65536 1048576"
    if [ "$qualify" = 1 ]; then sizes="1024 $sizes"; fi
    for size in $sizes; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          profiles="simd word mixed control auto"
          if [ "$rolling" = 1 ]; then profiles="plain-auto roll2 roll4 simd-roll4 plain-roll4"; fi
          if [ "$x64rolling" = 1 ]; then
            profiles="$profiles baseline-auto baseline-roll2 baseline-roll4 plain-roll2 simd-roll2"
          fi
          for profile in $profiles; do
            set -- plain "$profile"
            case "$profile" in
              auto) set -- control auto ;;
              plain-auto) set -- plain auto ;;
              roll2|roll4) set -- auto "$profile" ;;
              simd-roll4) set -- simd roll4 ;;
              plain-roll4) set -- plain roll4 ;;
              baseline-auto|baseline-roll2|baseline-roll4) set -- baseline "${profile#baseline-}" ;;
              plain-roll2) set -- plain roll2 ;;
              simd-roll2) set -- simd roll2 ;;
            esac
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 33554432 \
              > "$results/$engine-$profile-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" \
          "$wago" "$root/$arch/wago" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$results/wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
