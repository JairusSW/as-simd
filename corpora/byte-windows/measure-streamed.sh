#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
input=${2:?input payload}
out=${3:?output directory}
wago=${4:?Wago byte-window runner}
modules=build/window-streamed/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
round_bytes=4194304
mkdir -p "$out"
node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/host.json"

for size in 65536 1048576; do
  for order in forward reverse; do
    for runtime in node bun; do
      for pair in plain:roll-stream4-index roll4:roll4-index roll4-index:roll-stream4-index \
          plain:pairs-stream4-index pairs4:pairs4-index pairs4-index:pairs-stream4-index \
          hand8:pairs-stream4-index rows/rows-roll4:rows/rows-roll-stream4-index; do
        base=${pair%:*}
        candidate=${pair#*:}
        set -- "$modules/$base.wasm" "$modules/$candidate.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" "$round_bytes" \
          > "$out/$runtime-${base##*/}-to-${candidate##*/}-$order-$size.jsonl"
      done
    done
    AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round_bytes" \
      "$wago" "$modules" "$input" "$order" "$revision" \
      plain roll4 roll4-index roll-stream4-index pairs4 pairs4-index pairs-stream4-index hand8 \
      > "$out/wago-$order-$size.jsonl"
    AS_SIMD_WINDOW_BYTES="$size" AS_SIMD_WINDOW_ROUND_BYTES="$round_bytes" AS_SIMD_WINDOW_SUITE=rows \
      "$wago" "$modules/rows" "$input" "$order" "$revision" plain rows-roll4 rows-roll-stream4-index \
      > "$out/wago-rows-$order-$size.jsonl"
  done
done
