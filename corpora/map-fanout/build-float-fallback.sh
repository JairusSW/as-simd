#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?Pass a target architecture}
engine=${2:?Pass an engine profile}
out="${AS_SIMD_FINGERPRINT_MODULES:-build/map-fanout/float-fingerprint/fallback}/$arch-$engine"
asc=node_modules/.bin/asc
src=corpora/map-fanout/float-fingerprint.ts
mkdir -p "$out"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/plain.wasm"
"$asc" corpora/map-fanout/float-fingerprint-scalar.ts --config none --disable simd -O3 \
  --exportRuntime -o "$out/hand.wasm"
AS_SIMD_OPTIMIZE=0 "$asc" "$src" --config none --disable simd -O3 --exportRuntime --use HAND=0 \
  --transform ./transform -o "$out/direct.wasm"
for profile in default auto words inline; do
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    if [ "$profile" = default ]; then
      export AS_SIMD_WORD_HELPERS=0
    elif [ "$profile" != auto ]; then
      export AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HELPERS=1
    fi
    if [ "$profile" = inline ]; then export AS_SIMD_INLINE_WORDS=1; fi
    "$asc" "$src" --config none --disable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$out/$profile.wasm" --textFile "$out/$profile.wat"
  )
done
for variant in hand direct default auto words inline; do
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/$variant.wasm"
done
node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm"
node corpora/map-fanout/check.mjs --owned-memory "$out/plain.wasm" \
  "$out/direct.wasm" "$out/default.wasm" "$out/words.wasm" "$out/inline.wasm"
awk '
  /^ \(func .*\/signalFingerprint / { hot = 1 }
  /^ \)/ { hot = 0 }
  hot && /call .*\/(__new|portable-lanes)/ { boxed++ }
  hot && /f32.mul/ { fp++ }
  hot && /i64.mul/ { gp++ }
  END { exit boxed || !fp || !gp }
' "$out/auto.wat"
