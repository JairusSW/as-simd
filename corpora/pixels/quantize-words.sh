#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${2:-quantize}" in
  quantize) program=quantize-words; profiles="plain native polyfill control hand auto" ;;
  meter) program=quantize-word-meter; profiles="plain native control hand popcnt pair auto" ;;
  *) exit 2 ;;
esac
out="build/$program"
suite="float-formats-$program"
case "${1:-build}" in
  build)
    npm run build:transform
    mkdir -p "$out"
    node corpora/pixels/check-quantize.mjs "$out" --words
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do (
        unset AS_SIMD_WORD_FLOAT_NARROW AS_SIMD_WORD_PACKED_METER AS_SIMD_OPTIMIZE
        set -- --disable simd --transform ./transform
        source="$program"
        case "$profile" in
          plain) set -- --enable simd ;;
          native) set -- --enable simd --transform ./transform ;;
          polyfill) export AS_SIMD_OPTIMIZE=0 ;;
          control)
            if [ "$program" = quantize-word-meter ]; then export AS_SIMD_WORD_PACKED_METER=0
            else export AS_SIMD_WORD_FLOAT_NARROW=0; fi
            ;;
          hand) source="$program-hand"; set -- --disable simd ;;
          popcnt|pair) export AS_SIMD_WORD_PACKED_METER="$profile" ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/pixels/$source.ts" --config none \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        case "$profile" in
          plain|native) wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm" ;;
          *) wasm-tools validate --features all,-simd,-relaxed-simd "$dir/$profile.wasm" ;;
        esac
      ) done
      if [ "$program" = quantize-words ]; then
        rg -q 'f32\.min' "$dir/control.wat"
        test "$(rg -c 'f32\.load' "$dir/auto.wat")" -eq 32
      else
        for kernel in pcmWordMeter lumaWordMeter; do
          awk -v kernel="$kernel" '
            /^ \(func / { active=index($0, "/" kernel " ") != 0 }
            active && /i64.const 281479271743489/ { batched=1 }
            END { exit !batched }
          ' "$dir/auto.wat"
        done
      fi
      if rg -q 'f32\.(min|max)' "$dir/auto.wat"; then
        echo "Unexpected floating-point clamp in $dir/auto.wat" >&2
        exit 1
      fi
      set --
      for profile in $profiles; do set -- "$@" "$dir/$profile.wasm"; done
      if [ "$program" = quantize-words ]; then
        node corpora/pixels/check-quantize.mjs "$out" --words "$@"
        node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/native.wasm" "$dir/auto.wasm"
        if [ "$engine" = jsc ]; then bun corpora/pixels/check-quantize.mjs "$out" --words "$@"; fi
      else
        node corpora/pixels/check-quantize-word-meter.mjs "$out/special.bin" "$@"
        if [ "$engine" = jsc ]; then bun corpora/pixels/check-quantize-word-meter.mjs "$out/special.bin" "$@"; fi
      fi
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=16384 "$out/wago-build/wago" "$out/wago" "$out/special.bin" check "$revision" "$suite"
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    mkdir -p "$out/results"
    input="$out/audio.bin"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          if [ "$runtime" = node ]; then dir="$out/v8"; else dir="$out/jsc"; fi
          for profile in $profiles; do
            if [ "$profile" = auto ]; then continue; fi
            if [ "$order" = forward ]; then set -- "$profile" auto; else set -- auto "$profile"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
              > "$out/results/$runtime-$size-$profile-$order.jsonl"
          done
        done
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/results/wago-$size-$order-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$input" "$order" "$revision" "$suite" \
          > "$out/results/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
