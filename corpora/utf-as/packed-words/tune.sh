#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=${1:?pass arm64 or x64}
action=${2:?pass build, measure or adaptive}
payloads=${3:-../json-as/assembly/__benches__/payloads}
runner=${4:-}
out=build/utf-word-tuning
base=build/utf-fallback
if [ "$action" = build ]; then
  mkdir -p "$out"
  for profile in plain library sparse wide; do
    cp "$base/$arch-$profile.wasm" "$out/$arch-$profile.wasm"
  done
  set -- "$base/$arch-direct-check.wasm"
  for profile in edge short resume carry pairs adaptive adaptive-short; do
    for variant in direct scratch; do
      if [ "$variant" = direct ]; then
        binary="$out/$arch-$profile.wasm"
      else
        binary="$out/$arch-$profile-check.wasm"
        set -- "$@" "$binary"
      fi
      AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION="$profile" \
        node_modules/.bin/asc "$base/source/$variant-entry.ts" --config none \
        --disable simd --exportRuntime -O3 --transform ./transform -o "$binary"
    done
  done
  engines="v8 jsc"
  if [ "$arch" = x64 ]; then engines="$engines wago"; fi
  for engine in $engines; do
    selected=adaptive
    if [ "$arch" = x64 ] && [ "$engine" = jsc ]; then selected=short; fi
    (
      unset AS_SIMD_UTF8_SWAR_VALIDATION AS_SIMD_SWAR_BOOLEAN_ZERO
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc "$base/source/direct-entry.ts" --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-default.wasm"
    )
    cmp "$out/$arch-$engine-default.wasm" "$out/$arch-$selected.wasm"
  done
  node corpora/utf-as/packed-words/check.mjs "$@"
  node corpora/utf-as/validator/run.mjs "$out" "$payloads" check \
    "$arch-edge" "$arch-short" "$arch-resume" "$arch-carry" "$arch-pairs" "$arch-adaptive" "$arch-adaptive-short"
elif [ "$action" = measure ] || [ "$action" = adaptive ]; then
  receipts="$out/results"
  if [ "$action" = adaptive ]; then receipts="$out/adaptive"; fi
  mkdir -p "$receipts"
  export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1
  for order in forward reverse; do
    set -- "$arch-plain" "$arch-library" "$arch-sparse" "$arch-wide" \
      "$arch-edge" "$arch-short" "$arch-resume" "$arch-carry" "$arch-pairs"
    if [ "$action" = adaptive ]; then
      set -- "$arch-plain" "$arch-library" "$arch-sparse" "$arch-wide" \
        "$arch-short" "$arch-pairs" "$arch-adaptive" "$arch-adaptive-short"
    fi
    for engine in node bun; do
      "$engine" corpora/utf-as/validator/run.mjs "$out" "$payloads" "$order" "$@" \
        > "$receipts/$arch-$engine-$order.jsonl"
    done
    if [ -n "$runner" ]; then
      "$runner" "$out" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@" \
        > "$receipts/$arch-wago-$order.jsonl"
    fi
  done
else
  exit 2
fi
