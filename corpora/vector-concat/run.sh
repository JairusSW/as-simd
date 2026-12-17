#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_CONCAT_DIR:-build/vector-concat}
case "${1:?expected build or measure}" in
  build)
    arch=${2:?arm64 or x64}
    mkdir -p "$root"
    compile() {
      node_modules/.bin/asc corpora/vector-concat/streams.ts --config none --runtime incremental -O3 --exportRuntime "$@"
    }
    compile --enable simd -o "$root/plain.wasm"
    for engine in v8 jsc wago; do
      dir="$root/$engine"
      mkdir -p "$dir"
      cp "$root/plain.wasm" "$dir/plain.wasm"
      for variant in control auto; do (
        setting=0
        if [ "$variant" = auto ]; then setting=1; fi
        export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PACKED_CONCAT="$setting"
        compile --transform ./transform -o "$dir/$variant.wasm" -t "$dir/$variant.wat"
      ); done
    done
    node --input-type=module - "$root/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
let seed = 12219;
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
    wago=${3:?Wago runner}
    mkdir -p "$out"
    for size in 65536 1048576; do
      for order in forward reverse; do
        for engine in v8 jsc; do
          runtime=node
          if [ "$engine" = jsc ]; then runtime=bun; fi
          for variant in plain control; do
            set -- "$root/$engine/$variant.wasm" "$root/$engine/auto.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$root/input.bin" "$size" 4194304 \
              > "$out/$engine-$size-$variant-$order.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$root/input.bin" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 vector-concat > "$out/wago-$size-$order.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
