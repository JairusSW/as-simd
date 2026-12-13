#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build or measure}
root=build/word-widened-mix
suite=word-widened-mix
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain native polyfill control hand auto; do
        src=corpora/saturating-mix/word-widened-mix.ts
        simd=--disable
        optimize=1
        fold=0
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          native) simd=--enable ;;
          polyfill) optimize=0 ;;
          hand) src=corpora/saturating-mix/word-widened-mix-hand.ts; set -- ;;
          auto) fold= ;;
        esac
        (
          unset AS_SIMD_WORD_WIDENED_SATURATION
          if [ -n "$fold" ]; then export AS_SIMD_WORD_WIDENED_SATURATION="$fold"; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
            node_modules/.bin/asc "$src" --config none "$simd" simd -O3 --exportRuntime \
            "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/saturating-mix/word-widened-mix-check.mjs "$dir"
      node corpora/stream-order/traps.mjs --large-groups \
        "$dir/plain.wasm" "$dir/native.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    for fold in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_WIDENED_SATURATION="$fold" \
        node_modules/.bin/asc corpora/saturating-mix/word-widened-mix-live.ts --config none \
        --disable simd -O3 --transform ./transform -o "$root/$arch/rejected-$fold.wasm"
    done
    cmp "$root/$arch/rejected-0.wasm" "$root/$arch/rejected-1.wasm"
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
          for baseline in plain polyfill control hand native; do
            if [ "$baseline" = native ]; then set -- plain native; else set -- "$baseline" auto; fi
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$engine-$baseline-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
