#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?choose build or measure}
target=${2:?set target to arm64 or x64}
input=corpora/pixels/native-streams.ts
comparisons="auto pairs2 pairs4 pairs8 zip4 zip8"
suite=pixel-widen-native
case "${AS_SIMD_WIDEN_CORPUS:-streams}" in
  streams) root=${AS_SIMD_NATIVE_WIDEN_ROOT:-build/native-widen} ;;
  maps)
    root=${AS_SIMD_NATIVE_WIDEN_ROOT:-build/native-widen-maps}
    input=corpora/pixels/widen-maps.ts
    comparisons="hand auto pairs2 pairs4 pairs8 unfused8"
    suite=pixel-widen-maps
    ;;
  *) exit 2 ;;
esac
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out=$root/$engine
      mkdir -p "$out"
      for profile in plain $comparisons default; do
        set --
        entry=$input
        case "$profile" in
          plain) ;;
          hand) entry=corpora/pixels/widen-maps-hand.ts ;;
          *) set -- --transform ./transform ;;
        esac
        (
          case "$profile" in
            default) unset AS_SIMD_WIDEN_STREAM ;;
            unfused8) export AS_SIMD_WIDEN_STREAM=pairs8 AS_SIMD_WIDEN_MULTIPLY=0 ;;
            *) export AS_SIMD_WIDEN_STREAM="$profile" ;;
          esac
          AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "$entry" \
            --config none --enable simd --exportRuntime -O3 "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
        )
        wasm-tools validate "$out/$profile.wasm"
      done
      set -- "$out/plain.wasm"
      for profile in $comparisons default; do set -- "$@" "$out/$profile.wasm"; done
      node corpora/pixels/check-native.mjs "$@"
    done
    ;;
  measure)
    wago=${3:-$root/wago-runner/wago}
    out=$root/results
    mkdir -p "$out"
    node -e 'process.stdout.write(Buffer.from(Array.from({length: 256}, (_, i) => (i * 119) & 255)))' > "$root/input.bin"
    export AS_SIMD_BUFFER_PHASE=0
    for size in 131072 2097152; do
      for engine in v8 jsc; do
        runtime=node
        if [ "$engine" = jsc ]; then runtime=bun; fi
        for profile in $comparisons; do
          base=auto
          case "$profile" in
            auto|hand) base=plain ;;
            unfused8) base=pairs8 ;;
          esac
          "$runtime" corpora/applications/run.mjs "$root/$engine/$base.wasm" "$root/$engine/$profile.wasm" \
            "$root/input.bin" "$size" 16777216 > "$out/$engine-$size-$profile.jsonl"
        done
      done
      for order in forward reverse; do
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/wago-$size-$order-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES=$size "$wago" "$root/wago" "$root/input.bin" "$order" "$revision" "$suite" \
          > "$out/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
