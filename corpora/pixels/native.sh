#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?choose build or measure}
target=${2:?set target to arm64 or x64}
root=${AS_SIMD_NATIVE_WIDEN_ROOT:-build/native-widen}
profiles="auto pairs2 pairs4 pairs8 zip4 zip8 default"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out=$root/$engine
      mkdir -p "$out"
      for profile in plain $profiles; do
        set --
        if [ "$profile" != plain ]; then set -- --transform ./transform; fi
        (
          if [ "$profile" = default ]; then unset AS_SIMD_WIDEN_STREAM; else
            export AS_SIMD_WIDEN_STREAM="$profile"
          fi
          AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc corpora/pixels/native-streams.ts \
            --config none --enable simd --exportRuntime -O3 "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
        )
        wasm-tools validate "$out/$profile.wasm"
      done
      node corpora/pixels/check-native.mjs "$out/plain.wasm" "$out"/auto.wasm "$out"/pairs*.wasm "$out"/zip*.wasm "$out/default.wasm"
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
        for profile in auto pairs2 pairs4 pairs8 zip4 zip8; do
          base=auto
          if [ "$profile" = auto ]; then base=plain; fi
          "$runtime" corpora/applications/run.mjs "$root/$engine/$base.wasm" "$root/$engine/$profile.wasm" \
            "$root/input.bin" "$size" 16777216 > "$out/$engine-$size-$profile.jsonl"
        done
      done
      for order in forward reverse; do
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/wago-$size-$order-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES=$size "$wago" "$root/wago" "$root/input.bin" "$order" "$revision" pixel-widen-native \
          > "$out/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
