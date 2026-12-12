#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?Pass a target architecture}
engine=${2:?Pass an engine profile}
mode=${3:-fallback}
profiles="default auto words inline"
case "$mode" in
  fallback) root=build/map-fanout/float-fingerprint/fallback ;;
  lanes) root=build/map-fanout/float-fingerprint/float-lanes; profiles="$profiles lanes" ;;
  fused) root=build/map-fanout/float-fingerprint/float-fused; profiles="$profiles lanes fused" ;;
  scratch) root=build/map-fanout/float-fingerprint/float-scratch; profiles="$profiles lanes fused local fp private" ;;
  *) exit 2 ;;
esac
out="${AS_SIMD_FINGERPRINT_MODULES:-$root}/$arch-$engine"
asc=node_modules/.bin/asc
src=corpora/map-fanout/float-fingerprint.ts
mkdir -p "$out"
"$asc" "$src" --config none --enable simd -O3 --exportRuntime --use HAND=0 -o "$out/plain.wasm"
"$asc" corpora/map-fanout/float-fingerprint-scalar.ts --config none --disable simd -O3 \
  --exportRuntime -o "$out/hand.wasm"
AS_SIMD_OPTIMIZE=0 "$asc" "$src" --config none --disable simd -O3 --exportRuntime --use HAND=0 \
  --transform ./transform -o "$out/direct.wasm"
for profile in $profiles; do
  (
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    case "$profile" in
      fused|local|fp|private)
        unset AS_SIMD_WORD_FLOAT_LANES AS_SIMD_WORD_MAP_FUSION
        if [ "$arch" = x64 ]; then export AS_SIMD_WORD_MAP_FUSION=1; fi
        case "$profile" in
          fused) if [ "$engine" = wago ]; then export AS_SIMD_WORD_SCRATCH=0; fi ;;
          local) export AS_SIMD_WORD_SCRATCH=1 ;;
          fp) unset AS_SIMD_WORD_SCRATCH
              if [ "$arch-$engine" != arm64-wago ]; then export AS_SIMD_WORD_SCRATCH=float; fi ;;
          private) export AS_SIMD_WORD_SCRATCH=private ;;
        esac ;;
      lanes) unset AS_SIMD_WORD_FLOAT_LANES; export AS_SIMD_WORD_MAP_FUSION=0 ;;
      *) export AS_SIMD_WORD_FLOAT_LANES=0 AS_SIMD_WORD_MAP_FUSION=0 ;;
    esac
    if [ "$profile" = default ]; then
      export AS_SIMD_WORD_HELPERS=0
    elif [ "$profile" = words ] || [ "$profile" = inline ]; then
      export AS_SIMD_WORD_ARITHMETIC=1 AS_SIMD_WORD_HELPERS=1
    fi
    if [ "$profile" = inline ]; then export AS_SIMD_INLINE_WORDS=1; fi
    "$asc" "$src" --config none --disable simd -O3 --exportRuntime --use HAND=0 --transform ./transform \
      -o "$out/$profile.wasm" --textFile "$out/$profile.wat"
  )
done
for variant in hand direct $profiles; do
  wasm-tools validate --features all,-simd,-relaxed-simd "$out/$variant.wasm"
done
node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/auto.wasm"
if [ "$mode" != fallback ]; then
  node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/lanes.wasm"
fi
if [ "$mode" = fused ] || [ "$mode" = scratch ]; then
  node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/fused.wasm"
  awk '
    /^ \(func .*\/signalFingerprint / { hot = 1 }
    /^ \)/ { hot = 0 }
    hot && $1 == "loop" { loop++ }
    hot && loop == 1 && $1 == "i64.load" { loads++ }
    hot && loop == 1 && $1 == "i64.store" { stores++ }
    END { exit loop != 3 || loads != 4 || stores != 4 }
  ' "$out/fused.wat"
fi
if [ "$mode" = scratch ]; then
  node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/local.wasm" "$out/fp.wasm" "$out/private.wasm"
fi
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
