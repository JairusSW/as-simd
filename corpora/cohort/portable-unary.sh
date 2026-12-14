#!/bin/sh
set -eu
out=${AS_SIMD_UNARY_DIR:-build/portable-unary}
input=${2:-build/twitter.min.json}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
case "$1" in
  build)
    for profile in plain hand portable adaptive adaptive-end; do
      source=corpora/applications/index.ts
      if [ "$profile" = hand ]; then source=corpora/handwritten/index.ts; fi
      set --
      factor=
      case "$profile" in
        adaptive|adaptive-end) factor=$profile ;;
      esac
      case "$profile" in
        plain|hand) ;;
        *) set -- --transform ./transform ;;
      esac
      env -i PATH="$PATH" AS_SIMD_STREAM_FACTOR="$factor" node_modules/.bin/asc \
        "$source" --config none --enable simd -O3 --exportRuntime "$@" -o "$out/$profile.wasm"
    done
    shasum -a 256 "$out/"*.wasm > "$out/wasm.sha256"
    git rev-parse HEAD > "$out/revision"
    node corpora/check.mjs "$out/hand.wasm" "$out/plain.wasm" "$out/portable.wasm" "$out/adaptive.wasm" "$out/adaptive-end.wasm"
    node corpora/stream-order/traps.mjs --large-unary "$out/plain.wasm" "$out/portable.wasm" "$out/adaptive.wasm" "$out/adaptive-end.wasm"
    sh corpora/json-as/digit-runs/build-wago.sh "$out/wago"
    AS_SIMD_STREAM_SWEEP_BYTES=1048576 "$out/wago/wago" "$out" "$input" check "$revision" portable-unary
    ;;
  measure)
    export AS_SIMD_BUFFER_PHASE=0
    mkdir -p "$out/results"
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/results/host-start.json"
    for size in 65536 262144 524288 1048576; do
      for order in forward reverse; do
        for runtime in node bun; do
          for profile in adaptive adaptive-end; do
            set -- "$out/portable.wasm" "$out/$profile.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 16777216 > "$out/results/$runtime-$profile-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES=$size "$out/wago/wago" "$out" "$input" "$order" "$revision" portable-unary > "$out/results/wago-$order-$size.jsonl"
      done
    done
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/results/host-end.json"
    ;;
  *) exit 2 ;;
esac
