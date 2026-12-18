#!/bin/sh
set -eu
arch=${1:?pass arm64 or x64}
prior=${2:?pass the reference transform entry point}
root=${AS_SIMD_FLAC_COPY_BUILD_DIR:-build/flac-pack-crc-copy}
fixture=build/crc-structure-independent
asc=node_modules/.bin/asc

node corpora/flac/check-copy-pattern.mjs
mkdir -p "$root"
sed 's@"./encode"@"./record-writer"@' corpora/flac/pack-frame.ts > "$fixture/pack-frame.ts"
node --input-type=module - "$root" <<'JS'
import { readFileSync, writeFileSync } from "node:fs";
import { samples } from "./corpora/flac/input.mjs";
writeFileSync(process.argv[2] + "/pcm-16.bin", samples(readFileSync("corpora/flac/tone.wav"), 32768, 0));
JS

for engine in v8 jsc wago; do
  dir="$root/$arch/$engine"
  mkdir -p "$dir"
  for profile in control hand; do
    transformer=./transform
    if [ "$profile" = control ]; then transformer=$prior; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLAC_COPY_CRC=1 \
      "$asc" "$fixture/pack-frame.ts" --config none --enable simd --exportRuntime -O3 \
      --transform "$transformer" -o "$dir/$profile.wasm"
  done
  if cmp -s "$dir/control.wasm" "$dir/hand.wasm"; then
    echo "Expected structural copy fusion for $arch/$engine" >&2
    exit 1
  fi
  unset AS_SIMD_FLAC_COPY_CRC
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    "$asc" "$fixture/pack-frame.ts" --config none --enable simd --exportRuntime -O3 \
    --transform ./transform -o "$dir/renamed-default.wasm"
  expected=hand
  if [ "$engine" = wago ]; then expected=control; fi
  cmp "$dir/$expected.wasm" "$dir/renamed-default.wasm"
  if [ "$arch" = x64 ] && [ "$engine" != wago ]; then export AS_SIMD_FLAC_COPY_CRC=1; fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/flac/pack-frame.ts --config none --enable simd --exportRuntime --use HAND=0 -O3 \
    --transform "$prior" -o "$dir/prior-default.wasm"
  unset AS_SIMD_FLAC_COPY_CRC
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    "$asc" corpora/flac/pack-frame.ts --config none --enable simd --exportRuntime --use HAND=0 -O3 \
    --transform ./transform -o "$dir/default.wasm"
  cmp "$dir/default.wasm" "$dir/prior-default.wasm"
done

AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_FLAC_COPY_CRC=1 \
  "$asc" corpora/flac/pack-frame.ts --config none --disable simd --exportRuntime --use HAND=0 -O3 \
  --transform "$prior" -o "$root/$arch/prior-portable.wasm"
AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_FLAC_COPY_CRC=1 \
  "$asc" corpora/flac/pack-frame.ts --config none --disable simd --exportRuntime --use HAND=0 -O3 \
  --transform ./transform -o "$root/$arch/portable.wasm"
cmp "$root/$arch/prior-portable.wasm" "$root/$arch/portable.wasm"
if command -v wasm-tools >/dev/null; then
  wasm-tools validate --features all,-simd,-relaxed-simd "$root/$arch/portable.wasm"
fi
echo "Default SIMD profiles select the tested modules; the SIMD-free fallback is byte-identical."
