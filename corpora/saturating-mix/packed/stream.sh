#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
action=$2
root=build/packed-saturation-stream
asc=node_modules/.bin/asc
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$arch-$engine"
      mkdir -p "$out"
      for profile in plain predicted control pair quad carry always; do
        set -- --disable simd --transform ./transform
        entry=plain
        packed=0
        schedule=0
        case "$profile" in
          plain) set -- --enable simd ;;
          predicted) set -- --disable simd; entry=index; packed=3 ;;
          control) ;;
          *) schedule=$profile ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_SAT_STREAM="$schedule" \
          "$asc" "corpora/saturating-mix/packed/$entry.ts" --config none "$@" -O3 --exportRuntime \
            --use "PACKED_MODE=$packed" -o "$out/$profile.wasm" -t "$out/$profile.wat"
        if [ "$profile" != plain ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
        fi
        if [ "$schedule" != 0 ]; then rg -q '__as_simd_wordsSatStream[0-9]+' "$out/$profile.wat"; fi
      done
      node corpora/saturating-mix/packed/check.mjs "$out" --stream control predicted pair quad carry always
      node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" \
        "$out/pair.wasm" "$out/quad.wasm" "$out/carry.wasm" "$out/always.wasm"
    done
    node corpora/saturating-mix/packed/pcm.mjs "$root/pcm"
    ;;
  check|measure)
    runner=${3:?Wago runner}
    for size in 65536 1048576; do
      out="$root/results-$size"
      mkdir -p "$out"
      for stem in tone loud noise; do
        input="$root/pcm/$stem.pcm"
        if [ "$action" = check ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch-wago" "$input" check "$revision" packed-saturation-stream
          continue
        fi
        for order in forward reverse; do
          for runtime in node bun; do
            engine=v8
            if [ "$runtime" = bun ]; then engine=jsc; fi
            dir="$root/$arch-$engine"
            for mode in plain predicted pair quad carry always; do
              if [ "$order" = forward ]; then set -- control "$mode"; else set -- "$mode" control; fi
              "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
                > "$out/$runtime-$mode-$stem-$order.jsonl"
            done
          done
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch-wago" "$input" "$order" "$revision" packed-saturation-stream \
            > "$out/wago-$stem-$order.jsonl"
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
