#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
out="build/word-captures/$arch"
asc=node_modules/.bin/asc
# Keep later arithmetic changes out of the archived capture comparison.
export AS_SIMD_WORD_LANE_ALGEBRA=0
mkdir -p "$out"
for profile in plain hand; do
  source=corpora/applications/index.ts
  if [ "$profile" = hand ]; then source=corpora/handwritten/index.ts; fi
  "$asc" "$source" --config none --exportRuntime -O3 --enable simd -o "$out/$profile.wasm"
done
for profile in control captures lanes wide full stages; do
  mode=0 values=0 reverse=0
  case "$profile" in
    captures) mode=captures;;
    lanes|wide|stages) mode=captures; reverse=$profile;;
    full) mode=1; values=1;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LOCALS="$mode" AS_SIMD_WORD_VALUES="$values" AS_SIMD_WORD_REVERSE="$reverse" \
    "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 --disable simd --transform ./transform \
    -o "$out/$profile.wasm" -t "$out/$profile.wat"
  if [ "$profile" != full ]; then
    AS_SIMD_TARGET="$arch" AS_SIMD_WORD_LOCALS="$mode" AS_SIMD_WORD_VALUES="$values" AS_SIMD_WORD_REVERSE="$reverse" \
      "$asc" corpora/byte-permutations/captures.ts --config none -O3 --disable simd --transform ./transform \
      -o "$out/edge-$profile.wasm"
  fi
done
for profile in captures lanes wide stages; do
  awk '
    /^ \(func / {
      swap = $2 ~ /\/packedByteSwap$/
      found += swap
    }
    swap && $1 == "i64.load" { ++loads }
    swap && $1 == "call" && $2 ~ /__new$/ { ++allocations }
    END { if (found != 1 || loads != 2 || allocations) exit 1 }
  ' "$out/$profile.wat"
done
(
  unset AS_SIMD_WORD_LOCALS AS_SIMD_WORD_VALUES AS_SIMD_WORD_REVERSE
  AS_SIMD_TARGET="$arch" "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 \
    --disable simd --transform ./transform -o "$out/default.wasm"
)
selected=captures
if [ "$arch" = x64 ]; then selected=wide; fi
cmp "$out/default.wasm" "$out/$selected.wasm"
if [ "$arch" = arm64 ]; then
  (
    unset AS_SIMD_TARGET AS_SIMD_ENGINE AS_SIMD_WORD_LOCALS AS_SIMD_WORD_VALUES AS_SIMD_WORD_REVERSE
    "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 \
      --disable simd --transform ./transform -o "$out/portable-default.wasm"
    AS_SIMD_WORD_LOCALS=captures "$asc" corpora/applications/index.ts --config none --exportRuntime -O3 \
      --disable simd --transform ./transform -o "$out/portable-captures.wasm"
    cmp "$out/portable-default.wasm" "$out/portable-captures.wasm"
  )
fi
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/captures.wasm" "$out/lanes.wasm" "$out/wide.wasm" "$out/full.wasm" "$out/stages.wasm"
# The whole-page trap test fills allocator bookkeeping in the boxed control.
# The isolated fixtures below check its observable input and output instead.
node corpora/stream-order/traps.mjs "$out/plain.wasm" "$out/captures.wasm" "$out/lanes.wasm" "$out/wide.wasm" "$out/full.wasm" "$out/stages.wasm"
node corpora/byte-permutations/check-captures.mjs "$out/edge-control.wasm" "$out/edge-captures.wasm" "$out/edge-lanes.wasm" "$out/edge-wide.wasm" "$out/edge-stages.wasm"
