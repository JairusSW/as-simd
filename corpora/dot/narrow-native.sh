#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?choose build or measure}
target=${2:?set target to arm64 or x64}
out=${AS_SIMD_NARROW_NATIVE_ROOT:-build/shifted-narrow-native}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir=$out/$engine
      mkdir -p "$dir"
      for profile in plain hand control shifted pairwise packed default; do
        entry=corpora/dot/narrow-native.ts
        shift=0
        stereo=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) entry=corpora/dot/narrow-native-hand.ts; set -- ;;
          shifted) shift=1 ;;
          pairwise|packed) shift=1; stereo=$profile ;;
        esac
        (
          if [ "$profile" = default ]; then
            unset AS_SIMD_SHIFTED_NARROW AS_SIMD_STEREO_AVERAGE AS_SIMD_STEREO_LOCAL_COEFFICIENTS
          else
            export AS_SIMD_SHIFTED_NARROW="$shift" AS_SIMD_STEREO_AVERAGE="$stereo"
            export AS_SIMD_STEREO_LOCAL_COEFFICIENTS=0
          fi
          AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "$entry" \
            --config none --enable simd --exportRuntime -O3 "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
        wasm-tools validate "$dir/$profile.wasm"
      done
      set -- "$dir/plain.wasm" "$dir/hand.wasm" "$dir/control.wasm" "$dir/shifted.wasm" \
        "$dir/pairwise.wasm" "$dir/packed.wasm" "$dir/default.wasm"
      node corpora/check.mjs "$@"
      node corpora/dot/check-narrow.mjs "$@"
    done
    ;;
  measure)
    wago=${3:-$out/wago-runner/wago}
    mkdir -p "$out/results"
    node -e 'process.stdout.write(Buffer.from(Array.from({length: 256}, (_, i) => (i * 119) & 255)))' > "$out/input.bin"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 65536 1048576; do
      for engine in v8 jsc; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=bun; fi
        for profile in hand control shifted pairwise packed; do
          base=control
          case "$profile" in hand|control) base=plain ;; esac
          "$runtime" corpora/applications/run.mjs "$out/$engine/$base.wasm" "$out/$engine/$profile.wasm" \
            "$out/input.bin" "$size" 16777216 > "$out/results/$engine-$size-$profile.jsonl"
        done
      done
      for order in forward reverse; do
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/results/wago-$size-$order-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES=$size "$wago" "$out/wago" "$out/input.bin" "$order" "$revision" native-shifted-narrow \
          > "$out/results/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
