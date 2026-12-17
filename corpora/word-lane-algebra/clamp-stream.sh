#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build or measure}
root="build/clamp-stream/$arch"
source=corpora/word-lane-algebra/clamp-stream.ts
if [ "$action" = build ]; then
  for engine in v8 jsc wago; do
    out="$root/$engine"
    mkdir -p "$out"
    asc=node_modules/.bin/asc
    "$asc" "$source" --config none --enable simd --exportRuntime -O3 -o "$out/plain.wasm"
    for profile in control auto; do
      width=0
      if [ "$profile" = auto ]; then width=4; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_CLAMP_STREAM="$width" \
        "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
        -o "$out/$profile.wasm" -t "$out/$profile.wat"
      wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"
    done
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" env -u AS_SIMD_WORD_CLAMP_STREAM \
      "$asc" "$source" --config none --disable simd --exportRuntime -O3 --transform ./transform \
      -o "$out/default.wasm" -t "$out/default.wat"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/default.wasm"
    node corpora/word-lane-algebra/check-clamp-stream.mjs "$out"
    node corpora/stream-order/traps.mjs --prime-heap "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm" "$out/default.wasm"
  done
  exit
fi
test "$action" = measure
node --input-type=module - "$root/input.bin" <<'JS'
import { writeFileSync } from "node:fs";
const data = Buffer.alloc(1048576);
let seed = 1269487;
for (let offset = 0; offset < data.length; offset += 4) {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  data.writeUInt32LE(seed >>> 0, offset);
}
writeFileSync(process.argv[2], data);
JS
export AS_SIMD_PAIRED_BASELINES="plain control"
for phase in 0 1; do
  AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$root/results/phase-$phase" \
    sh corpora/measure-paired-streams.sh "$root" clamp-stream \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 auto
done
