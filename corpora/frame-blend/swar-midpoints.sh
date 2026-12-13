#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=word-midpoints
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain polyfill control hand auto; do
        src=corpora/frame-blend/swar-midpoints.ts
        simd=--disable
        fold=0
        optimize=1
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          polyfill) optimize=0 ;;
          hand) src=corpora/frame-blend/swar-midpoints-hand.ts; set -- ;;
          auto) fold=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_WORD_ROUNDED_AVERAGE="$fold" node_modules/.bin/asc "$src" --config none "$simd" simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if cmp -s "$dir/auto.wasm" "$dir/control.wasm"; then
        echo "The midpoint optimizer made no change for $arch/$engine." >&2
        exit 1
      fi
      node corpora/frame-blend/check-swar-midpoints.mjs "$dir"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago stream runner}
    results="$root/results/$arch"
    mkdir -p "$results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          dir="$root/$arch/$engine"
          for profile in plain polyfill hand auto auto-hand; do
            case "$profile" in auto-hand) base=hand; next=auto ;; *) base=control; next=$profile ;; esac
            if [ "$order" = forward ]; then set -- "$base" "$next"; else set -- "$next" "$base"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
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
