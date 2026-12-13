#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?architecture}
action=${2:?build or measure}
suite=range-shifts
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain control auto hand word-control word; do
        use_simd=--enable
        native=1
        word=1
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control) native=0 ;;
          hand) hand=1 ;;
          word-control) use_simd=--disable; word=0 ;;
          word) use_simd=--disable ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WRAPPING_NARROW="$native" \
          AS_SIMD_WORD_WRAPPING_SHIFTS="$word" node_modules/.bin/asc corpora/wrapping-narrow/range-shifts.ts \
          --config none -O3 "$use_simd" simd --exportRuntime --use "HAND=$hand" "$@" \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$use_simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/wrapping-narrow/check-range-shifts.mjs "$dir"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for pair in auto auto-hand word; do
            case "$pair" in auto) base=plain; next=auto ;; auto-hand) base=hand; next=auto ;; word) base=word-control; next=word ;; esac
            if [ "$order" = forward ]; then set -- "$base" "$next"; else set -- "$next" "$base"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$results/$arch-$suite-$pair-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
