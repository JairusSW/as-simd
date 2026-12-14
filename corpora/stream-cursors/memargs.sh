#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_MEMARGS_DIR:-build/stream-memargs}
asc=node_modules/.bin/asc
source=corpora/applications/index.ts
case "${1:?choose build or measure}" in
  build)
    npm run build:transform
    mkdir -p "$root"
    "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$root/plain.wasm"
    "$asc" corpora/handwritten/index.ts --config none --enable simd --exportRuntime -O3 -o "$root/hand.wasm"
    for engine in wago v8 jsc; do
      dir="$root/$engine"
      mkdir -p "$dir"
      cp "$root/plain.wasm" "$root/hand.wasm" "$dir/"
      for profile in control auto; do
        enabled=0
        if [ "$profile" = auto ]; then enabled=1; fi
        AS_SIMD_GROUP_MEMARGS=$enabled AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
          "$asc" "$source" --config none --enable simd --exportRuntime -O3 --transform ./transform \
          -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        wasm-tools validate --features all,-relaxed-simd "$dir/$profile.wasm"
      done
    done
    set -- "$root/plain.wasm" "$root/wago/auto.wasm" "$root/v8/auto.wasm" "$root/jsc/auto.wasm"
    node corpora/check.mjs "$@"
    node corpora/stream-order/traps.mjs --large-groups "$@"
    node corpora/stream-order/traps.mjs --large-cursor "$@"
    ;;
  measure)
    input=${2:?provide the corpus input}
    runner=${3:?provide the Wago stream runner}
    out="$root/results"
    mkdir -p "$out"
    for size in 65536 1048576; do
      for order in forward reverse; do
        node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$out/host-$order-$size.json"
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 arm64-streams > "$out/wago-$order-$size.jsonl"
        for engine in node bun; do
          hint=v8
          if [ "$engine" = bun ]; then hint=jsc; fi
          for control in control plain hand; do
            first="$root/$hint/$control.wasm"
            second="$root/$hint/auto.wasm"
            if [ "$order" = reverse ]; then temp=$first; first=$second; second=$temp; fi
            "$engine" corpora/applications/run.mjs "$first" "$second" "$input" "$size" 16777216 \
              > "$out/$engine-$control-$order-$size.jsonl"
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
