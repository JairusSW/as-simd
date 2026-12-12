#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=map-fingerprint-rotations
root="build/$suite/$arch"
fixture=corpora/map-fanout/fingerprint.ts
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$engine"
      mkdir -p "$out"
      for profile in plain control hand auto; do
        hand=0
        rotate=0
        set --
        case "$profile" in
          control) set -- --transform ./transform ;;
          hand) hand=2 ;;
          auto) set -- --transform ./transform; rotate=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_ROTATES="$rotate" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" --use SHIFTED=3 \
            "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      rg -Fq 'i64.rotl' "$out/auto.wat"
      if rg -Fq 'i64.rotl' "$out/control.wat"; then exit 1; fi
      (
        unset AS_SIMD_MAP_ROTATES
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 --use SHIFTED=3 \
            --transform ./transform -o "$out/default.wasm"
      )
      selected=control
      if [ "$arch-$engine" = arm64-wago ]; then selected=auto; fi
      cmp "$out/$selected.wasm" "$out/default.wasm"
      node corpora/map-fanout/check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    ;;
  measure)
    input=$3
    wago=$4
    results="build/$suite/results/$arch"
    mkdir -p "$results"
    for size in ${AS_SIMD_ROTATED_FINGERPRINT_BYTES:-65536 1048576}; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          for profile in plain hand auto; do
            set -- "$root/$engine/control.wasm" "$root/$engine/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 2 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
