#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?architecture}
suite=wrapping-shifts
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain control auto hand hand-auto; do
        hand=0
        rewrite=1
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control) rewrite=0 ;;
          hand) hand=1; set -- ;;
          hand-auto) hand=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WRAPPING_NARROW="$rewrite" \
          node_modules/.bin/asc corpora/wrapping-narrow/shifts.ts --config none -O3 --enable simd \
          --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      node corpora/wrapping-narrow/check-shifts.mjs "$dir"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand-auto.wasm" "$dir/auto.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results-$arch"
    mkdir -p "$results"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in plain auto auto-hand; do
            base=control
            next=$profile
            if [ "$profile" = auto-hand ]; then base=hand-auto; next=auto; fi
            set -- "$dir/$base.wasm" "$dir/$next.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
