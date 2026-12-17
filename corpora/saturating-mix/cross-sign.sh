#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?target architecture}
action=${2:?build, qualify, runner or measure}
corpus=cross-sign
suite=cross-sign-saturation
clamp=${AS_SIMD_UNSIGNED_CLAMP_CORPUS:-0}
if [ "$clamp" = 1 ]; then
  corpus=unsigned-clamps
  suite=unsigned-clamps
fi
out=${AS_SIMD_CROSS_SIGN_DIR:-build/$corpus/$arch}
driver=corpora/stream-order/wago.go
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    input=${3:?input fixture}
    mkdir -p "$out"
    cp "$input" "$out/input.bin"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto polyfill swar-control swar; do
        simd=--enable
        optimize=1
        cross=0
        unsigned=0
        source="corpora/saturating-mix/$corpus.ts"
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) source="corpora/saturating-mix/$corpus-hand.ts"; set -- ;;
          auto) cross=1; unsigned=$clamp ;;
          polyfill) simd=--disable; optimize=0 ;;
          swar-control) simd=--disable ;;
          swar) simd=--disable; cross=1; unsigned=$clamp ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_CROSS_SIGN_SATURATION="$cross" AS_SIMD_WORD_WIDENED_SATURATION=1 \
          AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP="$unsigned" \
          node_modules/.bin/asc "$source" --config none "$simd" simd \
            -O3 --exportRuntime "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        fi
      done
      node corpora/saturating-mix/cross-sign.mjs check "$dir"
      node corpora/check.mjs "$dir/plain.wasm" "$dir/hand.wasm" "$dir/auto.wasm" "$dir/swar.wasm"
      node corpora/stream-order/traps.mjs --large-groups "$dir/plain.wasm" "$dir/auto.wasm" "$dir/swar.wasm"
    done
    git rev-parse HEAD > "$out/source-revision"
    node_modules/.bin/asc --version > "$out/compiler-version"
    ;;
  qualify)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      native=control
      word=swar-control
      if [ "$clamp" = 0 ] && [ "$arch" = arm64 ]; then
        word=swar
        if [ "$engine" != v8 ]; then native=auto; fi
      elif [ "$clamp" = 0 ] && [ "$arch" = x64 ]; then
        native=auto
        word=swar
      fi
      for simd in enable disable; do
        profile=$native
        if [ "$simd" = disable ]; then profile=$word; fi
        (
          unset AS_SIMD_CROSS_SIGN_SATURATION AS_SIMD_WORD_WIDENED_SATURATION AS_SIMD_CROSS_SIGN_UNSIGNED_CLAMP
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE=1 node_modules/.bin/asc \
            "corpora/saturating-mix/$corpus.ts" --config none "--$simd" simd -O3 --exportRuntime \
            --transform ./transform -o "$dir/default-$simd.wasm"
        )
        cmp "$dir/$profile.wasm" "$dir/default-$simd.wasm"
      done
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" "$driver" "$revision" ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    AS_SIMD_PAIRED_RESULTS="$out/results/native" \
      sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
    swar="$out/results/swar"
    mkdir -p "$swar"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          runtime=node
          if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
          for baseline in polyfill swar-control plain hand; do
            dir="$out/$engine"
            set -- "$dir/$baseline.wasm" "$dir/swar.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$out/input.bin" "$size" 4194304 \
              > "$swar/$engine-$size-$baseline-swar-$order.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
