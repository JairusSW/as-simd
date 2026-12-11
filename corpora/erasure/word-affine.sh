#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
dir=build/word-affine
fixture=corpora/erasure/swar.ts
asc=node_modules/.bin/asc
case "$1" in
  build)
    mkdir -p "$dir"
    "$asc" corpora/erasure/index.ts --config none --enable simd -O3 --exportRuntime \
      --use AS_SIMD_GF256=1 --use AS_SIMD_BYTE_LANES=1 -o "$dir/plain.wasm"
    "$asc" "$fixture" --config none --disable simd -O3 --exportRuntime \
      --use AS_SIMD_HAND_AFFINE=1 -o "$dir/hand.wasm"
    for profile in control:0 auto:1; do
      AS_SIMD_WORD_AFFINE="${profile#*:}" "$asc" "$fixture" --config none --disable simd -O3 \
        --exportRuntime --transform ./transform -o "$dir/${profile%:*}.wasm"
    done
    if cmp -s "$dir/control.wasm" "$dir/auto.wasm"; then
      echo "The packed byte map did not lower" >&2
      exit 1
    fi
    for profile in hand control auto; do
      wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
    done
    node corpora/erasure/check.mjs --bytes "$dir/plain.wasm"
    node corpora/erasure/check.mjs --bytes "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    for flag in 0 1; do
      AS_SIMD_WORD_AFFINE="$flag" "$asc" corpora/erasure/live-affine.ts --config none --disable simd \
        -O3 --initialMemory 1 --transform ./transform -o "$dir/live-$flag.wasm"
    done
    if cmp -s "$dir/live-0.wasm" "$dir/live-1.wasm"; then
      echo "The biased byte map did not lower" >&2
      exit 1
    fi
    node corpora/erasure/check-live-affine.mjs "$dir/live-0.wasm" "$dir/live-1.wasm"
    ;;
  measure)
    output=$2
    payload=$3
    wago=$4
    mkdir -p "$output"
    for size in 65536 1048576; do
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir" "$payload" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 word-affine > "$output/wago-$order-$size.jsonl"
        for engine in node bun; do
          for baseline in control hand plain; do
            set -- "$dir/$baseline.wasm" "$dir/auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$engine" corpora/applications/run.mjs "$@" "$payload" "$size" 33554432 2 \
              > "$output/$engine-$baseline-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  build-mixed)
    mkdir -p "$dir/mixed"
    fixture=corpora/alu-mix/automatic-packed.ts
    "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime -o "$dir/mixed/plain.wasm"
    "$asc" corpora/alu-mix/packed.ts --config none --enable simd -O3 --exportRuntime \
      --use AS_SIMD_GP_BLOCKS=2 -o "$dir/mixed/hand.wasm"
    for engine in v8 jsc wago; do
      for flag in 0 1; do
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_AFFINE="$flag" AS_SIMD_NIBBLE_TABLES=0 \
          "$asc" "$fixture" --config none --enable simd -O3 --exportRuntime --transform ./transform \
            -o "$dir/mixed/$engine-$flag.wasm"
      done
      AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" "$asc" "$fixture" --config none --enable simd \
        -O3 --exportRuntime --transform ./transform -o "$dir/mixed/$engine-default.wasm"
      node corpora/alu-mix/check-stores.mjs "$dir/mixed/plain.wasm" "$dir/mixed/$engine-0.wasm" "$dir/mixed/$engine-1.wasm"
    done
    ln -sf wago-0.wasm "$dir/mixed/swar-0.wasm"
    ln -sf wago-1.wasm "$dir/mixed/swar-1.wasm"
    ;;
  measure-mixed)
    output=$2
    payload=$3
    wago=$4
    dir=$dir/mixed
    mkdir -p "$output"
    for order in forward reverse; do
      "$wago" "$dir" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
        word-helpers-packed > "$output/wago-$order.jsonl"
      for deployment in node:v8 bun:jsc; do
        engine=${deployment#*:}
        for baseline in "$engine-0" plain hand; do
          set -- "$dir/$baseline.wasm" "$dir/$engine-1.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "${deployment%:*}" corpora/applications/run.mjs "$@" "$payload" 65536 33554432 \
            > "$output/$engine-$baseline-$order.jsonl"
        done
      done
    done
    ;;
  measure-mixed-default)
    output=$2
    payload=$3
    wago=$4
    dir=$dir/mixed
    mkdir -p "$output" "$dir/wago-default"
    ln -sf ../plain.wasm "$dir/wago-default/plain.wasm"
    ln -sf ../hand.wasm "$dir/wago-default/hand.wasm"
    ln -sf ../wago-default.wasm "$dir/wago-default/swar-0.wasm"
    ln -sf ../wago-1.wasm "$dir/wago-default/swar-1.wasm"
    for order in forward reverse; do
      "$wago" "$dir/wago-default" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
        word-helpers-packed > "$output/wago-$order.jsonl"
      for deployment in node:v8 bun:jsc; do
        engine=${deployment#*:}
        set -- "$dir/$engine-default.wasm" "$dir/$engine-1.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "${deployment%:*}" corpora/applications/run.mjs "$@" "$payload" 65536 33554432 \
          > "$output/$engine-$engine-default-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
