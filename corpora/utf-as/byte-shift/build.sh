#!/bin/sh
set -eu
export AS_SIMD_UTF8_DIRTY_BLOCKS=0
cd "$(dirname "$0")/../../.."
arch=${1:?pass arm64 or x64}
input=${2:-../json-as/assembly/__benches__/payloads}
out=build/utf-nibbles
src="$out/$arch-source"
mkdir -p "$src"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
cp corpora/utf-as/validator/public-entry.ts "$src/entry.ts"
common="$src/assembly/utf/common.ts"
validator="$src/assembly/utf/validate.ts"
cp "$common" "$src/common-original.ts"
cp "$validator" "$src/validate-original.ts"
asc=node_modules/.bin/asc
"$asc" "$src/entry.ts" --config none --enable simd -O3 -o "$out/$arch-plain.wasm"
engines="v8 jsc"
if [ "$arch" = x64 ]; then engines="$engines wago"; fi
for engine in $engines; do
  set -- "$arch-plain"
  for mode in control automatic byte byte-signed merged merged-dense eager transitions; do
    cp "$src/common-original.ts" "$common"
    cp "$src/validate-original.ts" "$validator"
    shift=0 sign=0 transitions=0
    if [ "$arch" = arm64 ]; then sign=boolean; fi
    case "$mode" in
      automatic) shift=1;;
      byte) node corpora/utf-as/byte-shift/source-variants.mjs "$common" hand;;
      byte-signed) node corpora/utf-as/byte-shift/source-variants.mjs "$common" signed;;
      transitions)
        if [ "$arch" = arm64 ]; then shift=1; fi
        transitions=1;;
      merged|merged-dense|eager)
        if [ "$arch" = arm64 ]; then shift=1; fi
        node corpora/utf-as/byte-shift/source-variants.mjs "$validator" "$mode";;
    esac
    profile="$arch-$engine-$mode"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS=1 \
      AS_SIMD_FAST_SIGN_TESTS="$sign" AS_SIMD_BYTE_LANE_SHIFTS="$shift" AS_SIMD_GUARDED_TRANSITIONS="$transitions" \
      "$asc" "$src/entry.ts" --config none --enable simd -O3 --transform ./transform -o "$out/$profile.wasm"
    set -- "$@" "$profile"
  done
  cmp "$out/$arch-$engine-automatic.wasm" "$out/$arch-$engine-byte.wasm"
  if [ "$arch" = arm64 ]; then
    cp "$src/common-original.ts" "$common"
    cp "$src/validate-original.ts" "$validator"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "$src/entry.ts" \
      --config none --enable simd -O3 --transform ./transform -o "$out/$arch-$engine-preset.wasm"
    cmp "$out/$arch-$engine-preset.wasm" "$out/$arch-$engine-transitions.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS=0 AS_SIMD_BYTE_LANE_SHIFTS=0 \
      "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$out/cohort-$arch-$engine-control.wasm"
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
      --transform ./transform -o "$out/cohort-$arch-$engine-preset.wasm"
    cmp "$out/cohort-$arch-$engine-control.wasm" "$out/cohort-$arch-$engine-preset.wasm"
  fi
  node corpora/utf-as/validator/run.mjs "$out" "$input" check "$@"
done
cp "$src/common-original.ts" "$common"
cp "$src/validate-original.ts" "$validator"
cp corpora/utf-as/validator/entry.ts "$src/direct-entry.ts"
AS_SIMD_TARGET="$arch" "$asc" "$src/direct-entry.ts" --config none --disable simd -O3 \
  --transform ./transform -o "$out/$arch-simd-free.wasm"
node corpora/utf-as/validator/run.mjs "$out" "$input" check "$arch-simd-free"
