#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/packed-fingerprint
profiles="plain control hand vectors words2 words4 auto"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
suite=map-output-fingerprint-packed
action=${1:-build}
case "$action" in
  build)
    npm run build:transform
    mkdir -p "$out"
    node corpora/pixels/check-quantize.mjs "$out" --signed
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $profiles; do (
        unset AS_SIMD_MAP_FORWARD_WORDS AS_SIMD_MAP_PACKED_FORWARD
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control) export AS_SIMD_MAP_PACKED_FORWARD=0 ;;
          hand) hand=1; set -- ;;
          vectors) export AS_SIMD_MAP_PACKED_FORWARD=simd ;;
          words*)
            width="${profile#words}"
            if [ "$engine" = wago ]; then width="indexpack$width"; fi
            export AS_SIMD_MAP_FORWARD_WORDS="$width"
            ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/map-fanout/packed-fingerprint.ts \
          --config none --enable simd --exportRuntime -O3 --use HAND="$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
      ) done
      for profile in vectors words2 words4 auto; do
        test "$(rg -c 'loop .*as-simd-outputs-group' "$dir/$profile.wat")" -eq 2
      done
      set --
      for profile in $profiles; do set -- "$@" "$dir/$profile.wasm"; done
      node corpora/map-fanout/check-packed-fingerprint.mjs "$@"
      if [ "$engine" = jsc ]; then bun corpora/map-fanout/check-packed-fingerprint.mjs "$@"; fi
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago-build" corpora/stream-order/wago.go "$revision"
    AS_SIMD_STREAM_SWEEP_BYTES=16384 "$out/wago-build/wago" "$out/wago" "$out/special.bin" check "$revision" "$suite"
    ;;
  measure|measure-jsc)
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0
    input="$out/audio.bin"
    runtimes="node bun"
    if [ "$action" = measure-jsc ]; then runtimes=bun; fi
    for size in 1024 65536 1048576; do
      for order in forward reverse; do
        for runtime in $runtimes; do
          if [ "$runtime" = node ]; then dir="$out/v8"; else dir="$out/jsc"; fi
          for profile in plain control hand vectors words2 words4; do
            if [ "$order" = forward ]; then set -- "$profile" auto; else set -- auto "$profile"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 2 \
              > "$out/results/$runtime-$size-$profile-$order.jsonl"
          done
        done
        if [ "$action" = measure ]; then
          node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
            > "$out/results/wago-$size-$order-host.json"
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$out/wago-build/wago" "$out/wago" "$input" "$order" "$revision" "$suite" \
            > "$out/results/wago-$size-$order.jsonl"
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
