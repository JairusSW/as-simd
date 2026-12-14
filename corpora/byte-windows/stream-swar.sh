#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/word-window-stream
round_bytes=4194304
profiles="native control hand stream"
asc=node_modules/.bin/asc

case "$action" in
  build)
    for suite in three wide live; do
      case "$suite" in
        three) src=index; hand=hand; set -- ;;
        wide) src=wide; hand=wide-swar-hand; set -- --wide ;;
        live) src=stream-swar-live; set -- --wide ;;
      esac
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        mkdir -p "$dir"
        "$asc" "corpora/byte-windows/$src.ts" --config none --enable simd -O3 --use HAND=0 --exportRuntime \
          -o "$dir/native.wasm"
        for profile in control hand stream; do
          input=$src
          schedule=0
          case "$profile:$suite" in
            hand:live) continue ;;
            hand:*) input=$hand ;;
            stream:*) schedule=stream ;;
          esac
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_WINDOWS="$schedule" \
            "$asc" "corpora/byte-windows/$input.ts" --config none --disable simd -O3 --use HAND=0 \
              --exportRuntime --transform ./transform -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        done
        rg -q '__as_simd_wordsWindow[0-9]+' "$dir/stream.wat"
        if [ "$suite" = live ]; then
          node corpora/byte-windows/check-native.mjs "$@" "$dir/native.wasm" "$dir/control.wasm" "$dir/stream.wasm"
        else
          node corpora/byte-windows/check-native.mjs "$@" "$dir/native.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/stream.wasm"
        fi
      done
    done
    ;;
  verify-default)
    test "$arch" = arm64
    for suite in three wide; do
      src=wide
      if [ "$suite" = three ]; then src=index; fi
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        reference=stream
        if [ "$suite:$engine" = three:jsc ]; then reference=control; fi
        env -u AS_SIMD_WORD_WINDOWS AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          "$asc" "corpora/byte-windows/$src.ts" --config none --disable simd -O3 --use HAND=0 --exportRuntime \
            --transform ./transform -o "$dir/default.wasm"
        cmp "$dir/$reference.wasm" "$dir/default.wasm"
      done
    done
    ;;
  check|measure)
    input=${3:?payload}
    wago=${4:?Wago window runner}
    for suite in three wide; do
      out="$root/$suite/results"
      mkdir -p "$out"
      for engine in v8 jsc wago; do
        dir="$root/$suite/$arch-$engine"
        case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
        if [ "$action" = check ]; then
          if [ "$engine" = wago ]; then
            AS_SIMD_WINDOW_SUITE="$suite" "$wago" "$dir" "$input" check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles
          fi
          continue
        fi
        for size in 65536 1048576; do
          for order in forward reverse; do
            if [ "$engine" = wago ]; then
              AS_SIMD_WINDOW_SUITE="$suite" AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round_bytes" \
                "$wago" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles \
                > "$out/$arch-$engine-$order-$size.jsonl"
            else
              for base in native control hand; do
                if [ "$order" = forward ]; then set -- "$base" stream; else set -- stream "$base"; fi
                "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round_bytes" \
                  > "$out/$arch-$engine-$base-to-stream-$order-$size.jsonl"
              done
            fi
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
