#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=word-unary-stream
kind=${AS_SIMD_UNARY_KIND:-words}
root=${AS_SIMD_UNARY_MODULES:-build/$suite}
floatMemory=${AS_SIMD_WORD_FLOAT_STREAM_MEMORY:-direct}
group=UnaryStream
count=3
if [ "$kind" = float ]; then group=FloatStream; count=2; fi
if [ "$kind" = reverse ]; then group=ReverseStream; count=1; fi
if [ "$kind" = permutation ]; then group=PermuteStream; suite=word-permutation-stream; fi
case "$action" in
  build)
    width=${AS_SIMD_WORD_UNARY_WIDTH:-4}
    for engine in v8 jsc wago; do
      out="$root/$arch/$engine"
      mkdir -p "$out"
      for profile in plain hand control auto; do
        source=corpora/applications/index.ts
        feature=--disable
        stream=0
        float=0
        reverse=0
        permutation=0
        set -- --transform ./transform
        case "$profile" in
          plain) feature=--enable; set -- ;;
          hand) source=corpora/handwritten/index.ts; feature=--enable; set -- ;;
          auto) stream=$width ;;
        esac
        if [ "$kind" = float ]; then float=$stream; stream=4; fi
        if [ "$kind" = reverse ]; then reverse=$stream; stream=4; fi
        if [ "$kind" = permutation ]; then
          source=corpora/byte-permutations/channel-streams.ts
          permutation=$stream
          stream=0
          hand=0
          if [ "$profile" = hand ]; then feature=--disable; hand=1; fi
          set -- "$@" --use "PERMUTE_HAND=$hand"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_UNARY_STREAM="$stream" \
          AS_SIMD_WORD_FLOAT_STREAM="$float" AS_SIMD_WORD_FLOAT_STREAM_MEMORY="$floatMemory" \
          AS_SIMD_WORD_REVERSE_STREAM="$reverse" \
          AS_SIMD_WORD_PERMUTE_STREAM="$permutation" \
          node_modules/.bin/asc "$source" --config none "$feature" simd --exportRuntime -O3 \
            "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
        if [ "$feature" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
        fi
      done
      test "$(rg -c "^ *(block .*${group}[0-9]+\||\(func .*${group}[0-9]+ \(param)" "$out/auto.wat")" -eq "$count"
      selected=direct
      if [ "$engine" = wago ]; then selected=words; fi
      if [ "$arch" = arm64 ] && [ "$width" = 4 ] &&
          { [ "$kind" = words ] || { [ "$kind" = float ] && [ "$floatMemory" = "$selected" ]; }; }; then
        (
          unset AS_SIMD_WORD_UNARY_STREAM AS_SIMD_WORD_FLOAT_STREAM_MEMORY AS_SIMD_WORD_FLOAT_STREAM
          if [ "$kind" = words ]; then export AS_SIMD_WORD_FLOAT_STREAM=0; fi
          AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
            corpora/applications/index.ts --config none --disable simd --exportRuntime -O3 \
            --transform ./transform -o "$out/shipping.wasm"
        )
        cmp "$out/auto.wasm" "$out/shipping.wasm"
      fi
      node corpora/check.mjs "$out"/plain.wasm "$out"/hand.wasm "$out"/control.wasm "$out"/auto.wasm
      if [ "$kind" = permutation ]; then
        node corpora/stream-order/traps.mjs "$out"/plain.wasm "$out"/hand.wasm "$out"/auto.wasm
      else
        node corpora/stream-order/traps.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/auto.wasm
      fi
      if [ "$kind" = reverse ]; then
        if [ "$arch" = arm64 ] && [ "$width" = 8 ]; then
          (
            unset AS_SIMD_WORD_REVERSE_STREAM
            AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_UNARY_STREAM=4 \
              AS_SIMD_WORD_FLOAT_STREAM=0 AS_SIMD_WORD_FLOAT_STREAM_MEMORY="$floatMemory" \
              node_modules/.bin/asc corpora/applications/index.ts --config none --disable simd --exportRuntime -O3 \
                --transform ./transform -o "$out/reverse-shipping.wasm"
          )
          expected=auto
          if [ "$engine" = wago ]; then expected=control; fi
          cmp "$out/$expected.wasm" "$out/reverse-shipping.wasm"
        fi
        fixture=corpora/byte-permutations/reverse-streams.ts
        node_modules/.bin/asc "$fixture" --config none --enable simd -O3 \
          -o "$out/reverse-reference.wasm"
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_REVERSE_STREAM="$width" \
          node_modules/.bin/asc "$fixture" --config none --disable simd -O3 --transform ./transform \
          -o "$out/reverse-optimized.wasm" -t "$out/reverse-optimized.wat"
        test "$(rg -c '^ *(block .*ReverseStream[0-9]+\||\(func .*ReverseStream[0-9]+ \(param)' "$out/reverse-optimized.wat")" -eq 3
        wasm-tools validate --features all,-simd,-relaxed-simd "$out/reverse-optimized.wasm"
        node corpora/check.mjs "$out"/reverse-reference.wasm "$out"/reverse-optimized.wasm
        node corpora/stream-order/traps.mjs --kernels=swap16,swap32,swap64 "$out"/reverse-reference.wasm "$out"/reverse-optimized.wasm
      fi
    done
    ;;
  measure)
    input=$3
    wago=$4
    results="$root/results/$arch"
    mkdir -p "$results"
    export AS_SIMD_COHORT_ROUND_BYTES=4194304 AS_SIMD_BUFFER_PHASE=0
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
          out="$root/$arch/$engine"
          for base in control plain hand; do
            comparison=auto
            if [ "$base" != control ]; then comparison="auto-$base"; fi
            if [ "$order" = forward ]; then set -- "$base" auto; else set -- auto "$base"; fi
            "$runtime" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$input" "$size" \
              "$AS_SIMD_COHORT_ROUND_BYTES" > "$results/$arch-$suite-$comparison-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/$arch/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  verify-permutation)
    for engine in v8 jsc wago; do
      out="$root/$arch/$engine"
      mkdir -p "$out"
      (
        unset AS_SIMD_WORD_PERMUTE_STREAM AS_SIMD_WORD_UNARY_STREAM AS_SIMD_WORD_FLOAT_STREAM AS_SIMD_WORD_REVERSE_STREAM
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/byte-permutations/channel-streams.ts --config none --disable simd -O3 \
            --use PERMUTE_HAND=0 --exportRuntime --transform ./transform -o "$out/selected.wasm"
      )
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/selected.wasm"
    done
    ;;
  check-permutation-lanes)
    out="$root/$arch/typed"
    fixture=corpora/byte-permutations/shuffle-lane-streams.ts
    asc=node_modules/.bin/asc
    mkdir -p "$out"
    "$asc" "$fixture" --config none --enable simd -O3 -o "$out/plain.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_WORD_PERMUTE_STREAM=8 \
      "$asc" "$fixture" --config none --disable simd -O3 --transform ./transform \
        -o "$out/auto.wasm" -t "$out/auto.wat"
    test "$(rg -c '^ *(block .*PermuteStream[0-9]+([|$]|$)|\(func .*PermuteStream[0-9]+ \(param)' "$out/auto.wat")" -eq 3
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
    node corpora/stream-order/traps.mjs "$out/plain.wasm" "$out/auto.wasm"
    ;;
  *) exit 2 ;;
esac
