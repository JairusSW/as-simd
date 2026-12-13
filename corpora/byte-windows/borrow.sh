#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/word-extrema-borrow
profiles="native fallback packed hand borrow shift"
round_bytes=4194304
case "$action" in
  build)
    mkdir -p "$root"
    node_modules/.bin/asc corpora/byte-windows/borrow-probe.ts --config none --disable simd -O3 -o "$root/probe.wasm"
    node corpora/byte-windows/check-borrow.mjs "$root/probe.wasm"
    for width in three wide; do
      case "$width" in
        three) source=index; hand=hand; window=0; set -- ;;
        wide) source=wide; hand=wide-swar-hand; window=wide-load; set -- --wide ;;
      esac
      for engine in v8 jsc wago; do
        dir="$root/$width/$arch-$engine"
        mkdir -p "$dir"
        for profile in $profiles; do
          input=$source; pack=1; windows=$window; borrow=0
          case "$profile" in
            native)
              node_modules/.bin/asc "corpora/byte-windows/$input.ts" --config none --enable simd \
                --exportRuntime -O3 --use HAND=0 -o "$dir/native.wasm"
              continue ;;
            fallback) pack=0; windows=0 ;;
            hand) input=$hand; windows=0 ;;
            borrow) borrow=1 ;;
            shift) borrow=shift ;;
          esac
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_ARITHMETIC="$pack" \
            AS_SIMD_WORD_WINDOWS="$windows" AS_SIMD_WORD_EXTREMA_BORROW="$borrow" \
            node_modules/.bin/asc "corpora/byte-windows/$input.ts" --config none --disable simd \
              --exportRuntime -O3 --use HAND=0 --transform ./transform -o "$dir/$profile.wasm"
          wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm"
        done
        for variant in borrow shift; do
          if cmp -s "$dir/$variant.wasm" "$dir/packed.wasm"; then
            echo "No change for $width $engine $variant" >&2
            exit 1
          fi
        done
        node corpora/byte-windows/check-native.mjs "$@" "$dir/native.wasm" "$dir/packed.wasm" \
          "$dir/hand.wasm" "$dir/borrow.wasm" "$dir/shift.wasm"
      done
    done
    ;;
  verify-default)
    test "$arch" = arm64
    for width in three wide; do
      case "$width" in three) source=index; window=0 ;; wide) source=wide; window=wide-load ;; esac
      for engine in v8 jsc wago; do
        dir="$root/$width/$arch-$engine"
        env -u AS_SIMD_WORD_EXTREMA_BORROW AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_WINDOWS="$window" \
          node_modules/.bin/asc "corpora/byte-windows/$source.ts" --config none --disable simd \
            --exportRuntime -O3 --use HAND=0 --transform ./transform -o "$dir/default.wasm"
        case "$engine" in jsc) profile=borrow ;; *) profile=shift ;; esac
        cmp "$dir/default.wasm" "$dir/$profile.wasm"
      done
    done
    ;;
  measure)
    input=${3:?payload}
    wago=${4:?Wago window runner}
    for width in three wide; do
      out="$root/$width/results"
      mkdir -p "$out"
      for engine in v8 jsc wago; do
        target=$arch-$engine
        dir="$root/$width/$target"
        case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
        for size in 65536 1048576; do
          for order in forward reverse; do
            if [ "$engine" = wago ]; then
              AS_SIMD_WINDOW_SUITE="$width" AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round_bytes" \
                "$wago" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 $profiles \
                > "$out/$target-$order-$size.jsonl"
            else
              for pair in native:borrow fallback:packed packed:borrow packed:shift hand:borrow hand:shift; do
                base=${pair%:*}; candidate=${pair#*:}
                if [ "$order" = forward ]; then set -- "$base" "$candidate"
                else set -- "$candidate" "$base"; fi
                "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" "$round_bytes" \
                  > "$out/$target-$base-to-$candidate-$order-$size.jsonl"
              done
            fi
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
