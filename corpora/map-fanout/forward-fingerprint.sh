#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?choose build or measure}
target=${2:?set target to arm64 or x64}
out=${AS_SIMD_FORWARD_FINGERPRINT_ROOT:-build/forward-word-fingerprint}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
profiles="hand control words1 words2 words4 words8 stagger4"
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir=$out/$engine
      mkdir -p "$dir"
      for profile in plain $profiles default; do
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
        esac
        (
          unset AS_SIMD_MAP_FORWARD AS_SIMD_MAP_FORWARD_WORDS
          case "$profile" in
            control) export AS_SIMD_MAP_FORWARD=grouped AS_SIMD_MAP_FORWARD_WORDS=0 ;;
            words*) export AS_SIMD_MAP_FORWARD=grouped AS_SIMD_MAP_FORWARD_WORDS="${profile#words}" ;;
            stagger4) export AS_SIMD_MAP_FORWARD=grouped AS_SIMD_MAP_FORWARD_WORDS=stagger4 ;;
          esac
          AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc \
            corpora/map-fanout/forward-fingerprint.ts --config none --enable simd --exportRuntime --use "HAND=$hand" \
            -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        wasm-tools validate "$dir/$profile.wasm"
        case "$profile" in
          words1) test "$(rg -c 'loop .*as-simd-outputs-tail' "$dir/$profile.wat")" -eq 3 ;;
          words*|stagger4)
            test "$(rg -c 'loop .*as-simd-outputs-group' "$dir/$profile.wat")" -eq 3
            rg -q 'i64x2.extract_lane' "$dir/$profile.wat"
            ;;
        esac
      done
      set -- "$dir/plain.wasm"
      for profile in $profiles default; do set -- "$@" "$dir/$profile.wasm"; done
      node corpora/map-fanout/check.mjs "$@"
    done
    ;;
  measure)
    input=${3:?benchmark input}
    wago=${4:-$out/wago-runner/wago}
    mkdir -p "$out/results"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 65536 1048576; do
      for engine in v8 jsc; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=bun; fi
        for profile in $profiles; do
          base=control
          case "$profile" in hand|control) base=plain ;; esac
          "$runtime" corpora/applications/run.mjs "$out/$engine/$base.wasm" "$out/$engine/$profile.wasm" \
            "$input" "$size" 16777216 2 > "$out/results/$engine-$size-$profile.jsonl"
        done
      done
      for order in forward reverse; do
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/results/wago-$size-$order-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES=$size "$wago" "$out/wago" "$input" "$order" "$revision" map-output-fingerprint \
          > "$out/results/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
