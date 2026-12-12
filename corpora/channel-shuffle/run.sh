#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
dir="build/channel-shuffle/$arch"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$dir/$engine"
      mkdir -p "$out"
      for profile in plain direct control hand auto; do
        source=corpora/channel-shuffle/index.ts
        optimize=1
        routing=0
        set -- --disable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          direct) optimize=0 ;;
          hand) source=corpora/channel-shuffle/hand.ts; set -- --disable simd ;;
          auto) routing=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_WORD_BYTE_ROUTING="$routing" AS_SIMD_WORD_SCRATCH=private \
          node_modules/.bin/asc "$source" --config none -O3 --exportRuntime "$@" \
            -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      awk '
        /^ \(func / { kernel = /\$corpora\/channel-shuffle\/index\// }
        kernel && /call / { exit 1 }
      ' "$out/auto.wat"
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
      node corpora/channel-shuffle/check.mjs "$out"/plain.wasm "$out"/direct.wasm \
        "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/channel-shuffle/check.mjs --boundary "$out"/plain.wasm "$out"/hand.wasm "$out"/auto.wasm
      if [ "$arch" = arm64 ]; then
        (
          unset AS_SIMD_WORD_BYTE_ROUTING AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc corpora/channel-shuffle/index.ts --config none -O3 --disable simd \
              --exportRuntime --transform ./transform -o "$out/default.wasm"
        )
        cmp "$out/auto.wasm" "$out/default.wasm"
      fi
    done
    out="$dir/live"
    mkdir -p "$out"
    for routing in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_BYTE_ROUTING="$routing" AS_SIMD_WORD_SCRATCH=private \
        node_modules/.bin/asc corpora/channel-shuffle/live.ts --config none -O3 --disable simd --exportRuntime \
          --transform ./transform -o "$out/$routing.wasm"
    done
    node corpora/channel-shuffle/check.mjs "$out"/0.wasm "$out"/1.wasm
    ;;
  measure)
    input=$3
    wago=$4
    results="build/channel-shuffle/results/$arch"
    mkdir -p "$results"
    for size in ${AS_SIMD_CHANNEL_BYTES:-65536 1048576}; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          out="$dir/$engine"
          for profile in plain direct hand auto; do
            set -- "$out/control.wasm" "$out/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 \
              > "$results/$arch-channel-shuffle-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 channel-shuffle > "$results/$arch-channel-shuffle-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
