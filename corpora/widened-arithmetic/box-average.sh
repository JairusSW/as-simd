#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build or measure}
root=build/box-average
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for mode in plain simd word mixed control auto; do
        feature=--enable
        fold=0
        set --
        case "$mode" in
          plain) schedule=0 ;;
          simd) schedule=1 ;;
          word) schedule=2; feature=--disable ;;
          mixed) schedule=3 ;;
          control) schedule=0; set -- --transform ./transform ;;
          auto) schedule=0; fold=1; set -- --transform ./transform ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BOX_AVERAGE="$fold" \
          node_modules/.bin/asc corpora/widened-arithmetic/box-average.ts --config none "$feature" simd \
          -O3 --exportRuntime --use BOX_SCHEDULE="$schedule" "$@" \
          -o "$dir/$mode.wasm" -t "$dir/$mode.wat"
      done
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/word.wasm"
      rg -q 'i8x16.avgr_u' "$dir/auto.wat"
      rg -q 'i16x8.avgr_u' "$dir/auto.wat"
      (
        unset AS_SIMD_BOX_AVERAGE
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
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
    mkdir -p "$results"
    export AS_SIMD_BUFFER_PHASE=0
    node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()));' \
      > "$results/host.json"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in simd word mixed control auto; do
            set -- plain "$profile"
            if [ "$profile" = auto ]; then set -- control auto; fi
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 33554432 \
              > "$results/$engine-$profile-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" \
          "$wago" "$root/$arch/wago" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 box-average \
          > "$results/wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
