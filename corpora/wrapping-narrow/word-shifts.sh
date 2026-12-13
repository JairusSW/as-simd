#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=word-shifts
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain polyfill control hand auto; do
        src=corpora/wrapping-narrow/word-shifts.ts
        simd=--disable
        fold=0
        optimize=1
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          polyfill) optimize=0 ;;
          hand) src=corpora/wrapping-narrow/word-shifts-hand.ts; set -- ;;
          auto) fold=1 ;;
        esac
        if [ "$arch" = arm64 ] && [ "$profile" = auto ]; then
          unset AS_SIMD_WORD_WRAPPING_SHIFTS
        else
          export AS_SIMD_WORD_WRAPPING_SHIFTS="$fold"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          node_modules/.bin/asc "$src" --config none "$simd" simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if cmp -s "$dir/auto.wasm" "$dir/control.wasm"; then
        echo "The wrapping shift optimizer made no change for $arch/$engine." >&2
        exit 1
      fi
      node corpora/wrapping-narrow/check-shifts.mjs "$dir" swar
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    for fold in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_OPTIMIZE=1 AS_SIMD_WORD_WRAPPING_SHIFTS="$fold" \
        node_modules/.bin/asc corpora/wrapping-narrow/word-shifts-live.ts --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$root/live-$fold.wasm"
    done
    cmp "$root/live-0.wasm" "$root/live-1.wasm"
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
