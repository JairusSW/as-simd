#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=build/word-window-cursor-capture
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
fixtures=corpora/byte-windows

case "${1:?build or measure}" in
  build)
    mkdir -p "$root/locals" "$root/split"
    cp "${2:?input fixture}" "$root/input.bin"
    asc=node_modules/.bin/asc
    unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_WINDOWS
    for spec in locals:cursor-locals split:index; do
      out="$root/${spec%:*}"
      source="$fixtures/${spec#*:}.ts"
      "$asc" "$source" --config none --enable simd -O3 --exportRuntime -o "$out/native.wasm"
      profile=auto
      if [ "${spec%:*}" = split ]; then profile=default; fi
      "$asc" "$source" --config none --disable simd --transform ./transform -O3 --exportRuntime -o "$out/$profile.wasm"
    done
    AS_SIMD_WORD_WINDOWS=0 "$asc" "$fixtures/cursor-locals.ts" --config none --disable simd --transform ./transform \
      -O3 --exportRuntime -o "$root/locals/control.wasm"
    for profile in split add; do
      set --
      if [ "$profile" = add ]; then set -- --use SPLIT_ADD=1; fi
      "$asc" "$fixtures/split-three-tap.ts" --config none --disable simd -O3 --exportRuntime \
        "$@" -o "$root/split/$profile.wasm"
    done
    for module in locals/auto locals/control split/default split/split split/add; do
      wasm-tools validate --features all,-simd,-relaxed-simd "$root/$module.wasm"
    done
    for bounds in --bands --large; do
      node "$fixtures/check-native.mjs" "$bounds" "$root/locals/native.wasm" "$root/locals/auto.wasm"
      node "$fixtures/check-native.mjs" "$bounds" "$root/split/native.wasm" "$root/split/default.wasm" \
        "$root/split/split.wasm" "$root/split/add.wasm"
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" "$fixtures/wago.go" "$revision"
    GOOS=linux GOARCH=amd64 CGO_ENABLED=0 sh corpora/json-as/digit-runs/build-wago.sh \
      "$root/runner-amd64" "$fixtures/wago.go" "$revision"
    ;;
  measure)
    runner=${2:?Wago runner}
    host=${3:?host label}
    for suite in locals split; do
      out="$root/$suite"
      results="$out/$host"
      mkdir -p "$results"
      for phase in 0 1; do
        export AS_SIMD_BUFFER_PHASE="$phase"
        for size in 65536 1048576; do
          export AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES=4194304
          for order in forward reverse; do
            comparisons="native:auto control:auto"
            if [ "$suite" = split ]; then comparisons="default:split default:add"; fi
            for comparison in $comparisons; do
              first=${comparison%:*}
              second=${comparison#*:}
              if [ "$suite" = split ]; then profile=$second; else profile=$first; fi
              if [ "$order" = forward ]; then set -- "$first" "$second"; else set -- "$second" "$first"; fi
              for engine in node:v8 bun:jsc; do
                "${engine%:*}" corpora/applications/run.mjs "$out/$1.wasm" "$out/$2.wasm" "$root/input.bin" "$size" 4194304 \
                  > "$results/${engine#*:}-$profile-$phase-$size-$order.jsonl"
              done
            done
            set -- native control auto
            if [ "$suite" = split ]; then set -- native default split add; fi
            "$runner" "$out" "$root/input.bin" "$order" "$revision" "$@" > "$results/wago-$phase-$size-$order.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
