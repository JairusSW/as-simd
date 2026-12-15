#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."

arch=${1:-arm64}
out=${UTF_FIXED_MODULES:-build/utf-fixed-validator}
src="$out/source"
json="$out/json"
utf_fixtures=assembly/__benches__/fixtures/simdutf
json_payloads=assembly/__benches__/payloads
mkdir -p "$src" "$json"
git -C "${UTF_AS_DIR:-../utf-as}" archive ed2a0b277ac90850c644b6d5f99c4f6c139a0345 assembly |
  tar -x -C "$src"
docs=${UTF_FIXED_DOCS_DIR:-${UTF_AS_DIR:-../utf-as}/$utf_fixtures}
mkdir -p "$src/$utf_fixtures"
for name in chinese japanese russian korean; do
  cp "$docs/$name.html" "$src/$utf_fixtures/$name.html"
done
git -C "${JSON_AS_DIR:-../json-as}" archive 05a114f0f7223ee59513ea6c56a856933496fa58 \
  "$json_payloads/canada.min.json" "$json_payloads/citm_catalog.min.json" "$json_payloads/twitter.min.json" |
  tar -x -C "$json"
cp corpora/utf-as/validator/public-entry.ts "$src/entry.ts"
cat >> "$src/entry.ts" <<'AS'

import { SCRATCH } from "./assembly/utf/validate";
export function scratchPtr(): usize { return SCRATCH; }
AS
asc=node_modules/.bin/asc
export AS_SIMD_UTF8_FIXED_DOCS="$src/$utf_fixtures" AS_SIMD_UTF8_MANAGED_INPUT=1
"$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 -o "$out/$arch-plain.wasm"
for engine in v8 jsc wago; do
  modes="current fixed latin"
  if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = 1 ]; then modes="current entry"; fi
  if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = call ]; then modes="current entry-call"; fi
  if [ "${UTF_FIXED_ENTRY_ONLY:-0}" = latin ]; then modes="current latin-entry"; fi
  set -- "$arch-plain"
  for mode in $modes; do
    enabled=0
    if [ "$mode" = fixed ]; then enabled=1; fi
    if [ "$mode" = latin ]; then enabled=latin; fi
    if [ "$mode" = entry ]; then enabled=entry; fi
    if [ "$mode" = entry-call ]; then enabled=entry-call; fi
    if [ "$mode" = latin-entry ]; then enabled=latin-entry; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF8_FIXED_VALIDATE="$enabled" \
      "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform \
      -o "$out/$arch-$engine-$mode.wasm" -t "$out/$arch-$engine-$mode.wat"
    if [ "$mode" != current ] && cmp -s "$out/$arch-$engine-current.wasm" "$out/$arch-$engine-$mode.wasm"; then
      echo "Expected $mode validation in $arch-$engine-$mode" >&2
      exit 1
    fi
    if rg -q 'loop .*ascii-run' "$out/$arch-$engine-current.wat"; then
      rg -q 'loop .*ascii-run' "$out/$arch-$engine-$mode.wat"
    fi
    set -- "$@" "$arch-$engine-$mode"
  done
  node corpora/utf-as/validator/run.mjs "$out" "$json/$json_payloads" check "$@"
  node corpora/utf-as/native-dirty/check-fixed.mjs "$out" "$@"
  selected=
  case "$arch-$engine-${UTF_FIXED_ENTRY_ONLY:-0}" in
    arm64-v8-call) selected=entry-call ;;
    x64-v8-latin) selected=latin-entry ;;
  esac
  if [ -n "$selected" ]; then
    (
      unset AS_SIMD_UTF8_FIXED_VALIDATE
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" "$src/entry.ts" --config none --enable simd --exportRuntime -O3 --transform ./transform \
        -o "$out/$arch-$engine-default.wasm"
    )
    cmp "$out/$arch-$engine-default.wasm" "$out/$arch-$engine-$selected.wasm"
  fi
done
