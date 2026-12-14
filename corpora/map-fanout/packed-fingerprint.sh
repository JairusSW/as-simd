#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "${2:-fingerprint}" in
  fingerprint)
    source=packed-fingerprint; profiles="plain control hand vectors words2 words4 auto"
    suite=map-output-fingerprint-packed; spans=2; loop='loop .*as-simd-outputs-group'
    ;;
  meter)
    source=packed-meter; profiles="plain control hand direct pack split auto"
    suite=float-formats-packed-meter; spans=1; loop='loop .*as-simd-fused-reduction-group4'
    ;;
  monitor)
    source=packed-monitor; profiles="plain control hand vectors staged words2 auto"
    suite=map-output-fingerprint-monitor; spans=2; loop='loop .*as-simd-outputs-group-batch-'
    ;;
  *) exit 2 ;;
esac
out="build/$source"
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
        unset AS_SIMD_MAP_FORWARD_WORDS AS_SIMD_MAP_PACKED_FORWARD AS_SIMD_MAP_PACKED_REDUCTION AS_SIMD_MAP_PACKED_METER
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control)
            if [ "$source" = packed-monitor ]; then export AS_SIMD_MAP_PACKED_METER=0
            else export AS_SIMD_MAP_PACKED_FORWARD=0 AS_SIMD_MAP_PACKED_REDUCTION=0; fi
            ;;
          hand) hand=1; set -- ;;
          vectors) export AS_SIMD_MAP_PACKED_FORWARD=simd ;;
          words*)
            width="${profile#words}"
            if [ "$engine" = wago ]; then width="indexpack$width"; fi
            export AS_SIMD_MAP_FORWARD_WORDS="$width"
            ;;
          direct) export AS_SIMD_MAP_REDUCTION=1 ;;
          pack) export AS_SIMD_MAP_EXTRA_REDUCTIONS=pack ;;
          split) export AS_SIMD_MAP_SPLIT_EXTREMA=2 ;;
          staged) export AS_SIMD_MAP_PACKED_METER=staged ;;
        esac
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/map-fanout/$source.ts" \
          --config none --enable simd --exportRuntime -O3 --use HAND="$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
      ) done
      test "$(rg -c "$loop" "$dir/auto.wat")" -eq 2
      if [ "$source" = packed-monitor ]; then
        for profile in auto vectors; do
          awk -v profile="$profile" '
            /loop .*as-simd-outputs-group$/ { active=1; meter=0; digest=0 }
            active && /i(8x16|16x8)\.sub/ { meter=1 }
            active && profile=="auto" && /i64\.mul/ { digest=1 }
            active && profile=="vectors" && /i64x2\.mul/ { digest=1 }
            /br_if .*as-simd-outputs-group$/ { if (!meter || !digest) bad=1; groups++; active=0 }
            END { exit bad || groups != 2 }
          ' "$dir/$profile.wat"
        done
      fi
      set --
      for profile in $profiles; do set -- "$@" "$dir/$profile.wasm"; done
      checker="corpora/map-fanout/check-$source.mjs"
      case "$source" in
        packed-meter) set -- "$out/special.bin" "$@" ;;
        packed-monitor) checker=corpora/map-fanout/check-packed-meter.mjs; set -- "$out/special.bin" --monitor "$@" ;;
      esac
      node "$checker" "$@"
      if [ "$engine" = jsc ]; then bun "$checker" "$@"; fi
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
          for profile in $profiles; do
            if [ "$profile" = auto ]; then continue; fi
            if [ "$order" = forward ]; then set -- "$profile" auto; else set -- auto "$profile"; fi
            "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 "$spans" \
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
