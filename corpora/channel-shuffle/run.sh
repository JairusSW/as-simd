#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=${AS_SIMD_CHANNEL_SUITE:-channel-shuffle}
dir="build/$suite/$arch"
case "$suite" in
  channel-shuffle) profiles="plain direct control hand auto"; outputs=1; stem=index ;;
  word-stride4-gather) profiles="plain control hand auto"; outputs=1; stem=index ;;
  stereo-byte-stores) profiles="plain control hand auto"; outputs=2; stem=stereo; swap=280375465148160 ;;
  stereo-halfword-stores) profiles="plain control hand auto"; outputs=2; stem=stereo16; swap=4294901760 ;;
  native-stereo-shuffles) profiles="plain control hand auto"; outputs=2; stem=native-stereo ;;
  native-channel-interleave) profiles="plain control hand auto"; outputs=1; stem=native-interleave ;;
  native-quad-channels) profiles="plain control hand auto"; outputs=1; stem=native-quad ;;
  *) exit 2 ;;
esac
native=0
case "$suite" in native-*) native=1 ;; esac
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$dir/$engine"
      mkdir -p "$out"
      for profile in $profiles; do
        source=corpora/channel-shuffle/index.ts
        optimize=1
        routing=0
        stereo=0
        narrow=0
        widen=0
        quad=0
        set -- --disable simd --transform ./transform
        case "$profile" in
          plain) set -- --enable simd ;;
          direct) optimize=0 ;;
          hand) source=corpora/channel-shuffle/hand.ts; set -- --disable simd ;;
          auto) routing=1 ;;
        esac
        if [ "$suite" = word-stride4-gather ]; then
          source=corpora/channel-shuffle/stride-four.ts
          case "$profile" in
            control) routing=1 ;;
            hand) source=corpora/channel-shuffle/stride-four-hand.ts ;;
            auto) routing=mul ;;
          esac
        fi
        if [ "$native" = 1 ]; then
          source="corpora/channel-shuffle/$stem.ts"
          set -- --enable simd --transform ./transform
          case "$profile" in
            plain) set -- --enable simd ;;
            hand) source="corpora/channel-shuffle/$stem-hand.ts"; set -- --enable simd ;;
            auto)
              case "$suite" in
                native-stereo-shuffles) narrow=1 ;;
                native-channel-interleave) widen=1 ;;
                native-quad-channels) quad=1 ;;
              esac ;;
          esac
          if [ "$suite" = native-quad-channels ] && [ "$arch" = arm64 ] && [ "$engine" = wago ]; then narrow=1; fi
        elif [ "$outputs" = 2 ]; then
          source="corpora/channel-shuffle/$stem.ts"
          routing=1
          if [ "$profile" = hand ]; then source="corpora/channel-shuffle/$stem-hand.ts"; fi
          if [ "$profile" = auto ]; then stereo=1; fi
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_CHANNEL_NARROW="$narrow" AS_SIMD_CHANNEL_WIDEN="$widen" \
          AS_SIMD_QUAD_CHANNELS="$quad" \
          AS_SIMD_WORD_BYTE_ROUTING="$routing" AS_SIMD_WORD_STEREO_STORES="$stereo" AS_SIMD_WORD_SCRATCH=private \
          node_modules/.bin/asc "$source" --config none -O3 --exportRuntime "$@" \
            -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      awk '
        /^ \(func / { kernel = /\$corpora\/channel-shuffle\/index\// }
        kernel && /call / { exit 1 }
      ' "$out/auto.wat"
      if [ "$suite" = word-stride4-gather ]; then
        rg -q 'i64.const 4294967552' "$out/auto.wat"
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
        node corpora/channel-shuffle/check.mjs --boundary "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
        (
          unset AS_SIMD_WORD_BYTE_ROUTING AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "$source" --config none -O3 --disable simd --exportRuntime \
              --transform ./transform -o "$out/default.wasm"
        )
        selected=control
        case "$arch-$engine" in arm64-jsc|arm64-wago|x64-wago) selected=auto ;; esac
        cmp "$out/$selected.wasm" "$out/default.wasm"
        continue
      fi
      if [ "$suite" = native-quad-channels ]; then
        rg -q 'i16x8.narrow_i32x4_u' "$out/auto.wat"
        if rg -q 'i8x16.shuffle' "$out/auto.wat"; then exit 1; fi
        node corpora/channel-shuffle/quad-check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
        (
          unset AS_SIMD_QUAD_CHANNELS AS_SIMD_CHANNEL_NARROW AS_SIMD_CHANNEL_WIDEN AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime \
              --transform ./transform -o "$out/default.wasm"
        )
        selected=control
        case "$arch-$engine" in x64-v8|x64-wago) selected=auto ;; esac
        cmp "$out/$selected.wasm" "$out/default.wasm"
        continue
      fi
      if [ "$suite" = native-stereo-shuffles ]; then
        rg -q 'i8x16.narrow_i16x8_u' "$out/auto.wat"
        rg -q 'i16x8.narrow_i32x4_u' "$out/auto.wat"
        if rg -q 'i8x16.shuffle' "$out/auto.wat"; then exit 1; fi
        node corpora/channel-shuffle/stereo-check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
        (
          unset AS_SIMD_CHANNEL_NARROW AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime \
              --transform ./transform -o "$out/default.wasm"
        )
        selected=control
        case "$arch-$engine" in arm64-wago|x64-v8|x64-wago) selected=auto ;; esac
        cmp "$out/$selected.wasm" "$out/default.wasm"
        continue
      fi
      if [ "$suite" = native-channel-interleave ]; then
        rg -q 'i16x8.extend_low_i8x16_u' "$out/auto.wat"
        rg -q 'i32x4.extend_high_i16x8_u' "$out/auto.wat"
        if rg -q 'i8x16.shuffle' "$out/auto.wat"; then exit 1; fi
        node corpora/channel-shuffle/check.mjs --boundary "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
        if [ "$arch" = arm64 ]; then
          (
            unset AS_SIMD_CHANNEL_NARROW AS_SIMD_CHANNEL_WIDEN AS_SIMD_WORD_SCRATCH
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
              node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime \
                --transform ./transform -o "$out/default.wasm"
          )
          selected=control
          if [ "$engine" = wago ]; then selected=auto; fi
          cmp "$out/$selected.wasm" "$out/default.wasm"
        fi
        continue
      fi
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
      if [ "$outputs" = 2 ]; then
        test "$(rg -c "^ *i64.const $swap\$" "$out/auto.wat")" -eq 8
        set -- "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
        if [ "$stem" = stereo16 ]; then set -- --halfwords "$@"; fi
        node corpora/channel-shuffle/stereo-check.mjs "$@"
        (
          unset AS_SIMD_WORD_BYTE_ROUTING AS_SIMD_WORD_STEREO_STORES AS_SIMD_WORD_SCRATCH
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
            node_modules/.bin/asc "corpora/channel-shuffle/$stem.ts" --config none -O3 --disable simd \
              --exportRuntime --transform ./transform -o "$out/default.wasm"
        )
        selected=auto
        if [ "$arch" = x64 ] && [ "$stem" = stereo ]; then selected=control; fi
        cmp "$out/$selected.wasm" "$out/default.wasm"
        continue
      fi
      node corpora/channel-shuffle/check.mjs "$out"/plain.wasm "$out"/direct.wasm \
        "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
      node corpora/channel-shuffle/check.mjs --boundary "$out"/plain.wasm "$out"/hand.wasm "$out"/auto.wasm
      (
        unset AS_SIMD_WORD_SCRATCH
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_BYTE_ROUTING=1 \
          node_modules/.bin/asc corpora/channel-shuffle/index.ts --config none -O3 --disable simd \
            --exportRuntime --transform ./transform -o "$out/shift-profile.wasm"
      )
      cmp "$out/auto.wasm" "$out/shift-profile.wasm"
    done
    if [ "$native" = 1 ]; then exit 0; fi
    out="$dir/live"
    mkdir -p "$out"
    modes="0 1"
    if [ "$suite" = word-stride4-gather ]; then modes="1 mul"; fi
    for mode in $modes; do
      source=corpora/channel-shuffle/live.ts
      routing=$mode; stereo=0
      if [ "$outputs" = 2 ]; then
        source="corpora/channel-shuffle/$stem-live.ts"
        routing=1; stereo=$mode
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_BYTE_ROUTING="$routing" \
        AS_SIMD_WORD_STEREO_STORES="$stereo" AS_SIMD_WORD_SCRATCH=private \
        node_modules/.bin/asc "$source" --config none -O3 --disable simd --exportRuntime \
          --transform ./transform -o "$out/$mode.wasm"
    done
    checker=check
    if [ "$outputs" = 2 ]; then checker=stereo-check; fi
    set --
    for mode in $modes; do set -- "$@" "$out/$mode.wasm"; done
    if [ "$stem" = stereo16 ]; then set -- --halfwords "$@"; fi
    node "corpora/channel-shuffle/$checker.mjs" "$@"
    ;;
  measure)
    input=$3
    wago=$4
    results="build/$suite/results/$arch"
    mkdir -p "$results"
    for size in ${AS_SIMD_CHANNEL_BYTES:-65536 1048576}; do
      if [ "$suite" = native-quad-channels ] && [ "$((size % 64))" -ne 0 ]; then
        echo "RGBA measurements require complete 64-byte input groups" >&2
        exit 2
      fi
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          out="$dir/$engine"
          for profile in $profiles; do
            if [ "$profile" = control ]; then continue; fi
            set -- "$out/control.wasm" "$out/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 "$outputs" \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
