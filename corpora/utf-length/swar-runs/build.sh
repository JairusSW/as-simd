#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=$1
out="build/swar-clean-runs/$arch"
asc=node_modules/.bin/asc
utf=${UTF_AS_DIR:-../utf-as}
revision=ed2a0b277ac90850c644b6d5f99c4f6c139a0345
mkdir -p "$out" build/swar-clean-runs/source
git -C "$utf" show "$revision:assembly/utf/length.ts" > build/swar-clean-runs/source/length.ts
cp corpora/utf-length/swar-runs/hand.ts build/swar-clean-runs/source/hand.ts
for variant in plain simd control group4 group8 group16 entry8 hand window8 window8k; do
  source=length
  setting=0
  case "$variant" in
    plain) set -- --enable simd;;
    simd) set -- --enable simd --transform ./transform;;
    control) set -- --disable simd --transform ./transform;;
    group*) setting=${variant#group}; set -- --disable simd --transform ./transform;;
    entry8|window8*) setting=$variant; set -- --disable simd --transform ./transform;;
    hand) source=hand; set -- --disable simd;;
  esac
  AS_SIMD_SWAR_CLEAN_RUNS="$setting" AS_SIMD_TARGET="$arch" "$asc" "build/swar-clean-runs/source/$source.ts" \
    --config none --exportRuntime -O3 "$@" -o "$out/$variant.wasm" -t "$out/$variant.wat"
done
for variant in group4 group8 group16 entry8 window8 window8k; do
  test "$(rg -c 'loop \$[^ ]+-as-simd-clean-words$' "$out/$variant.wat")" -eq 2
done
node corpora/utf-length/swar-runs/check.mjs "$out"/*.wasm
node corpora/utf-length/swar-runs/check-window.mjs
