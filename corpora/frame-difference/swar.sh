#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=word-residuals
root="build/$suite"
source=corpora/frame-difference/swar.ts
hand=corpora/frame-difference/swar-hand.ts
profiles="plain polyfill control hand auto"
if [ "${AS_SIMD_RESIDUAL_SATURATED:-0}" = 1 ]; then
  source=corpora/frame-difference/saturated.ts
  root="build/$suite-saturated"
fi
if [ "${AS_SIMD_RESIDUAL_SELECT:-0}" = 1 ]; then
  suite=word-residuals-select
  root="build/$suite"
  source=corpora/frame-difference/selected.ts
  hand=corpora/frame-difference/selected-hand.ts
  profiles="$profiles native"
fi
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$root/$arch/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do
        src=$source
        simd=--disable
        fold=0
        optimize=1
        selected=0
        set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          polyfill) optimize=0 ;;
          hand) src=$hand; set -- ;;
          auto) fold=1 ;;
          native) simd=--enable; selected=1 ;;
        esac
        if [ "$arch" = arm64 ] && [ "$profile" = auto ]; then
          unset AS_SIMD_WORD_ABS_DIFF
        else
          export AS_SIMD_WORD_ABS_DIFF="$fold"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" AS_SIMD_SELECTED_DIFFERENCES="$selected" \
          node_modules/.bin/asc "$src" --config none "$simd" simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      if cmp -s "$dir/auto.wasm" "$dir/control.wasm"; then
        echo "The residual optimizer made no change for $arch/$engine." >&2
        exit 1
      fi
      node corpora/frame-difference/check.mjs "$dir" $profiles
      set -- "$dir/hand.wasm" "$dir/auto.wasm"
      if [ -f "$dir/native.wasm" ]; then set -- "$@" "$dir/native.wasm"; fi
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$@"
    done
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
          comparisons="plain polyfill hand auto auto-hand"
          if [ "$suite" = word-residuals-select ]; then comparisons="$comparisons auto-plain native"; fi
          for profile in $comparisons; do
            case "$profile" in
              auto-hand) base=hand; next=auto ;;
              auto-plain) base=plain; next=auto ;;
              native) base=plain; next=native ;;
              *) base=control; next=$profile ;;
            esac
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
