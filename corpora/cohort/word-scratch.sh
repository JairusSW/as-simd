#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/word-scratch-cohort
suite=word-scratch-cohort
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain control local private default; do
        simd=--disable
        set -- --transform ./transform
        unset AS_SIMD_WORD_SCRATCH
        export AS_SIMD_PACKED_STORE_SCRATCH=0
        case "$profile" in
          plain) simd=--enable; set -- ;;
          local) export AS_SIMD_WORD_SCRATCH=1 ;;
          private) export AS_SIMD_WORD_SCRATCH=private ;;
          default) unset AS_SIMD_PACKED_STORE_SCRATCH ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
          corpora/applications/index.ts --config none "$simd" simd --exportRuntime -O3 \
          "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/check.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/local.wasm" "$dir/private.wasm" "$dir/default.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in plain local private default; do
            if [ "$order" = forward ]; then set -- control "$profile"; else set -- "$profile" control; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" \
              "$AS_SIMD_COHORT_ROUND_BYTES" > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
