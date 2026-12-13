#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_GAIN_SUITE:-word-gain}
case "$suite" in word-gain|word-widened-gain) ;; *) exit 2 ;; esac
root="build/$suite"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in plain polyfill control hand auto default; do
        src="corpora/saturating-mix/$suite.ts"
        simd=--disable
        fold=0
        optimize=1
        widen=0
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          polyfill) optimize=0 ;;
          hand) src=corpora/saturating-mix/word-gain-hand.ts; set -- ;;
          auto) fold=all ;;
        esac
        if [ "$suite" = word-widened-gain ]; then
          if [ "$profile" = default ]; then continue; fi
          fold=1
          if [ "$profile" = auto ]; then widen=1; fi
        fi
        if [ "$profile" = default ]; then
          unset AS_SIMD_WORD_SATURATING_GAIN
          if [ "$arch" != arm64 ]; then continue; fi
        else
          export AS_SIMD_WORD_SATURATING_GAIN="$fold"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_WORD_WIDENED_GAIN="$widen" \
          node_modules/.bin/asc "$src" --config none "$simd" simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if cmp -s "$dir/auto.wasm" "$dir/control.wasm"; then
        echo "The packed gain optimizer made no change for $arch/$engine." >&2
        exit 1
      fi
      check=$arch
      if [ "$suite" = word-widened-gain ]; then check=widened; fi
      node corpora/saturating-mix/word-gain-check.mjs "$dir" "$check"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      if [ "$suite" = word-widened-gain ] && [ "$arch" = arm64 ]; then
        (
          unset AS_SIMD_WORD_WIDENED_GAIN AS_SIMD_WORD_SATURATING_GAIN
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/saturating-mix/$suite.ts" \
            --config none --disable simd -O3 --exportRuntime --transform ./transform -o "$dir/default.wasm"
        )
        cmp "$dir/default.wasm" "$dir/auto.wasm"
      fi
    done
    if [ "$suite" = word-widened-gain ]; then
      for fold in 0 1; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_WIDENED_GAIN="$fold" node_modules/.bin/asc \
          corpora/saturating-mix/word-widened-gain-live.ts --config none --disable simd -O3 --exportRuntime \
          --transform ./transform -o "$root/live-$fold.wasm"
      done
      cmp "$root/live-0.wasm" "$root/live-1.wasm"
    fi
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
