#!/bin/sh
set -eu
action=${1:?build or measure}
root=build/cohort-pointwise/arm64
input=build/twitter.min.json
case "$action" in
  build)
    AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR="$root" node corpora/cohort/build.mjs arm64
    for engine in v8 jsc; do
      AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_CURSOR_MAPS=0 \
        node_modules/.bin/asc corpora/applications/index.ts --config none --disable simd \
          -O3 --exportRuntime --transform ./transform -o "$root/control-$engine.wasm"
      wasm-tools validate --features all,-simd,-relaxed-simd "$root/control-$engine.wasm"
      node corpora/check.mjs "$root/plain.wasm" "$root/control-$engine.wasm" "$root/swar-$engine.wasm"
    done
    ;;
  measure)
    mkdir -p "$root/paired"
    for engine in v8 jsc; do
      case "$engine" in v8) runtime=${AS_SIMD_NODE:-node} ;; jsc) runtime=${AS_SIMD_BUN:-bun} ;; esac
      for order in forward reverse; do
        if [ "$order" = forward ]; then set -- control swar; else set -- swar control; fi
        case "$1" in control) first="$root/control-$engine.wasm" ;; swar) first="$root/swar-$engine.wasm" ;; esac
        case "$2" in control) second="$root/control-$engine.wasm" ;; swar) second="$root/swar-$engine.wasm" ;; esac
        AS_SIMD_BUFFER_PHASE=0 "$runtime" corpora/applications/run.mjs "$first" "$second" \
          "$input" 1048576 4194304 > "$root/paired/$engine-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
