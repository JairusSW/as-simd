#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_WORD_DOT_DIR:-build/word-dot-streams}
case "${1:?expected build or measure}" in
  build)
    arch=${2:?x64 or arm64}
    mkdir -p "$root"
    asc=node_modules/.bin/asc
    compile() {
      "$asc" corpora/dot/base-streams.ts --config none --runtime incremental -O3 --exportRuntime "$@"
    }
    compile --enable simd -o "$root/plain.wasm"
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      mkdir -p "$dir"
      cp "$root/plain.wasm" "$dir/plain.wasm"
      AS_SIMD_OPTIMIZE=0 compile --transform ./transform -o "$dir/control.wasm"
      for schedule in packed center scalar; do
        AS_SIMD_OPTIMIZE=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_DOT_STREAMS="$schedule" \
          compile --transform ./transform -o "$dir/$schedule.wasm" -t "$dir/$schedule.wat"
      done
      AS_SIMD_OPTIMIZE=1 AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_DOT_STREAMS=1 \
        compile --transform ./transform -o "$dir/default.wasm" -t "$dir/default.wat"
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
    for size in 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          runtime=node
          if [ "$engine" = jsc ]; then runtime=bun; fi
          for control in plain control center scalar; do
            set -- "$root/$engine/$control.wasm" "$root/$engine/packed.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$root/input.bin" "$size" 4194304 \
              > "$out/$engine-$size-$control-$order.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$root/input.bin" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 word-byte-dots > "$out/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
