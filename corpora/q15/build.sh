#!/bin/sh
set -eu
out=build/corpora/q15
mkdir -p "$out"
for key in $(env | sed -n 's/^\(AS_SIMD_[A-Z0-9_]*\)=.*/\1/p'); do unset "$key"; done
for target in portable x64; do
  for mode in plain off auto hand hand-plain; do
    set --; hand=0; rule=1
    case "$mode" in hand-plain) hand=1;; hand) hand=1; set -- --transform ./transform;; auto) set -- --transform ./transform;; off) rule=0; set -- --transform ./transform;; esac
    AS_SIMD_TARGET="$target" AS_SIMD_Q15="$rule" node_modules/.bin/asc corpora/q15/index.ts --config none --enable simd -O3 --use "HAND=$hand" "$@" -o "$out/$target-$mode.wasm" -t "$out/$target-$mode.wat"
  done
  cmp "$out/$target-auto.wasm" "$out/$target-hand.wasm"
  grep -q i16x8.q15mulr_sat_s "$out/$target-auto.wat"
done
cmp "$out/portable-auto.wasm" "$out/portable-hand-plain.wasm"
node corpora/q15/check.mjs
