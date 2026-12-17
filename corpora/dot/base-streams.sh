#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_BASE_DOT_DIR:-build/base-dot-streams}
case "${1:?expected build or measure}" in
  build)
    mkdir -p "$root"
    asc=node_modules/.bin/asc
    compile() {
      "$asc" corpora/dot/base-streams.ts --config none --runtime stub -O3 \
        --enable simd --exportRuntime "$@"
    }
    compile -o "$root/plain.wasm"
    for engine in v8 jsc wago; do
      mkdir -p "$root/$engine"
      cp "$root/plain.wasm" "$root/$engine/plain.wasm"
      for mode in control auto; do
        setting=0
        if [ "$mode" = auto ]; then setting=${AS_SIMD_BASE_DOT_EXPERIMENT:-}; fi
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_BASE_BYTE_DOTS="$setting" \
          compile --transform ./transform -o "$root/$engine/$mode.wasm" -t "$root/$engine/$mode.wat"
      done
    done
    node --input-type=module - "$root/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 18831;
const bytes = Buffer.alloc(1 << 20);
for (let i = 0; i < bytes.length; i++) {
  seed = (Math.imul(seed, 1664525) + 1013904223) | 0;
  bytes[i] = seed >>> 24;
}
writeFileSync(process.argv[2], bytes);
JS
    ;;
  measure)
    out=${2:?results directory}
    wago=${3:?Wago stream runner}
    mkdir -p "$out"
    export AS_SIMD_INPUT_SPANS=3 AS_SIMD_BUFFER_PHASE=0
    for bytes in 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          runtime=node
          if [ "$engine" = jsc ]; then runtime=bun; fi
          for baseline in plain control; do
            set -- "$root/$engine/$baseline.wasm" "$root/$engine/auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$root/input.bin" "$bytes" 16777216 \
              > "$out/$engine-$bytes-$baseline-$order.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$bytes" "$wago" "$root/wago" "$root/input.bin" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 base-byte-dots > "$out/wago-$bytes-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
