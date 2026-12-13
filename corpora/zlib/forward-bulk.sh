#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
out="build/zlib-forward/$arch"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain swar-control swar-auto; do
        simd=--disable; forward=0; set -- --transform ./transform
        case "$profile" in
          plain) simd=--enable; set -- ;;
          swar-auto) forward=1 ;;
        esac
        for entry in app encode; do
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FORWARD_WORD_BULK="$forward" AS_SIMD_ADLER_WORD_GROUP=0 \
            node_modules/.bin/asc "corpora/zlib/$entry.ts" --config none "$simd" simd -O3 \
            --use HAND=0 --exportRuntime "$@" -o "$dir/$entry-$profile.wasm" -t "$dir/$entry-$profile.wat"
        done
      done
      test "$(rg -c 'memory\.copy' "$dir/encode-swar-auto.wat")" -eq 1
      if rg -q 'memory\.copy' "$dir/encode-swar-control.wat"; then exit 1; fi
      node corpora/zlib/check.mjs "$dir" plain swar-control swar-auto
    done
    ;;
  measure)
    input=$3
    wago=$4
    mkdir -p "$out/results"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          runtime=node
          if [ "$engine" = jsc ]; then runtime=bun; fi
          for base in plain swar-control; do
            set -- "$out/$engine/app-$base.wasm" "$out/$engine/app-swar-auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 33554432 2 \
              > "$out/results/$arch-zlib-forward-$base-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$out/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 zlib-forward \
          > "$out/results/$arch-zlib-forward-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
