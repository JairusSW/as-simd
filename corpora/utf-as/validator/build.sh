#!/bin/sh
set -eu
export AS_SIMD_UTF8_DIRTY_BLOCKS=0
export AS_SIMD_BYTE_LANE_SHIFTS=0
cd "$(dirname "$0")/../../.."
out=build/utf-clean
source=${UTF_AS_DIR:-../utf-as}
inputs=${1:-../json-as/assembly/__benches__/payloads}
arch=${2:-x64}
revision=ed2a0b277ac90850c644b6d5f99c4f6c139a0345
mkdir -p "$out/source"
git -C "$source" archive "$revision" assembly | tar -x -C "$out/source"
cp corpora/utf-as/validator/entry.ts "$out/source/entry.ts"
validator="$out/source/assembly/utf/validate.ts"
cp "$validator" "$out/validate-original.ts"
for profile in plain current hand2 hand4 mixed4 auto2 auto4 auto2-no-retry offset2 offset4 \
  auto2-adaptive auto4-adaptive offset4-adaptive auto2-4096 auto4-4096 offset4-4096; do
  set -- --transform ./transform
  group=0
  retry=512
  case "$profile" in
    plain) set --;;
    hand2|hand4|mixed4)
      node corpora/utf-as/validator/hand.mjs "$validator" "$profile";;
    auto2) group=2;;
    auto4) group=4;;
    auto2-no-retry) group=2; retry=0;;
    offset2|offset4) group=$profile;;
    *-adaptive|*-4096)
      group=${profile%-*}
      group=${group#auto}
      retry=${profile##*-};;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ASCII_RUNS="$group" AS_SIMD_ASCII_RETRY="$retry" \
    node_modules/.bin/asc "$out/source/entry.ts" --config none --enable simd -O3 "$@" \
    -o "$out/$profile.wasm"
  cp "$out/validate-original.ts" "$validator"
done
node corpora/utf-as/validator/run.mjs "$out" "$inputs" check \
  plain current hand2 hand4 mixed4 auto2 auto4 auto2-no-retry offset2 offset4 \
  auto2-adaptive auto4-adaptive offset4-adaptive auto2-4096 auto4-4096 offset4-4096
node corpora/utf-as/validator/check-ir.mjs
cp corpora/utf-as/validator/public-entry.ts "$out/source/public-entry.ts"
node_modules/.bin/asc "$out/source/public-entry.ts" --config none --enable simd -O3 \
  -o "$out/public-plain.wasm"
set -- public-plain
for target in x64 arm64; do
  engines="v8 jsc"
  if [ "$target" = x64 ]; then engines="$engines wago"; fi
  for engine in $engines; do
    profile="public-$target-$engine"
    AS_SIMD_TARGET="$target" AS_SIMD_ENGINE="$engine" AS_SIMD_ASCII_RUNS=1 \
      node_modules/.bin/asc "$out/source/public-entry.ts" --config none --enable simd -O3 \
      --transform ./transform -o "$out/$profile.wasm"
    set -- "$@" "$profile"
  done
done
node corpora/utf-as/validator/run.mjs "$out" "$inputs" check "$@"
