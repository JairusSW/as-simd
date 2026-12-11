#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
fixture=${2:-build/twitter.min.json}
dir=build/affine-counts
asc=node_modules/.bin/asc
mkdir -p "$dir/$arch"
node --input-type=module - "$fixture" "$dir/twitter-bmp.utf16le" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
const text = readFileSync(process.argv[2], "utf8");
const bmp = text.replace(/[\u{10000}-\u{10ffff}]/gu, "\ufffd");
writeFileSync(process.argv[3], Buffer.from(bmp, "utf16le"));
JS
"$asc" corpora/affine-counts/index.ts --config none --enable simd -O3 --exportRuntime -o "$dir/plain.wasm"
"$asc" corpora/affine-counts/hand.ts --use WIDE=0 --config none --enable simd -O3 --exportRuntime -o "$dir/hand.wasm"
"$asc" corpora/affine-counts/hand.ts --use WIDE=1 --config none --enable simd -O3 --exportRuntime -o "$dir/handwide.wasm"
"$asc" corpora/affine-counts/live.ts --config none --enable simd -O3 -o "$dir/live-plain.wasm"
for engine in v8 jsc wago; do
  output="$dir/$arch/$engine"
  mkdir -p "$output"
  cp "$dir/plain.wasm" "$dir/hand.wasm" "$dir/handwide.wasm" "$output/"
  for mode in control auto2 auto4 auto8 wide4; do
    lanes=8
    case "$mode" in
      control) width=0;;
      auto*) width=${mode#auto};;
      wide4) width=4; lanes=16;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BATCH_AFFINE="$width" \
      AS_SIMD_BATCH_AFFINE_LANES="$lanes" "$asc" corpora/affine-counts/index.ts \
      --config none --enable simd -O3 --exportRuntime --transform ./transform \
      -o "$output/$mode.wasm" -t "$output/$mode.wat"
    if [ "$mode" != control ]; then
      test "$(grep -c 'loop \$[^ ]*-affine-count$' "$output/$mode.wat")" -eq 4
    fi
  done
  node corpora/affine-counts/check.mjs apps "$output"/plain.wasm "$output"/hand*.wasm \
    "$output"/control.wasm "$output"/auto*.wasm "$output"/wide4.wasm
done
for lanes in 8 16; do
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_BATCH_SINGLE=0 AS_SIMD_BATCH_AFFINE=4 \
    AS_SIMD_BATCH_AFFINE_LANES="$lanes" "$asc" corpora/affine-counts/live.ts \
    --config none --enable simd -O3 --transform ./transform \
    -o "$dir/$arch/live-$lanes.wasm" -t "$dir/$arch/live-$lanes.wat"
  test "$(grep -c 'loop \$[^ ]*-affine-count$' "$dir/$arch/live-$lanes.wat")" -eq 3
done
node corpora/affine-counts/check.mjs live "$dir/live-plain.wasm" "$dir/$arch"/live-*.wasm
