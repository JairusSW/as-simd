#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
arch=${1:?pass arm64 or x64}
action=${2:?pass build, measure, adaptive, prefix-build, prefix, lookback-build, lookback or classify}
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
      AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION="$profile" AS_SIMD_UTF8_PREFIX_PAIR=0 \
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
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UTF8_PREFIX_PAIR=0 \
        node_modules/.bin/asc "$base/source/direct-entry.ts" --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$out/$arch-$engine-default.wasm"
    )
    cmp "$out/$arch-$engine-default.wasm" "$out/$arch-$selected.wasm"
  done
  node corpora/utf-as/packed-words/check.mjs "$@"
  node corpora/utf-as/validator/run.mjs "$out" "$payloads" check \
    "$arch-edge" "$arch-short" "$arch-resume" "$arch-carry" "$arch-pairs" "$arch-adaptive" "$arch-adaptive-short"
elif [ "$action" = prefix-build ]; then
  mkdir -p "$out"
  for profile in plain library; do
    cp "$base/$arch-$profile.wasm" "$out/$arch-$profile.wasm"
  done
  for profile in prefix-control prefix-fused; do
    flag=0
    if [ "$profile" = prefix-fused ]; then flag=1; fi
    for entry in direct scratch; do
      suffix=
      if [ "$entry" = scratch ]; then suffix=-check; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION=adaptive \
        AS_SIMD_UTF8_PREFIX_PAIR="$flag" node_modules/.bin/asc "$base/source/$entry-entry.ts" \
        --config none --disable simd --exportRuntime -O3 --transform ./transform \
        -o "$out/$arch-$profile$suffix.wasm"
    done
  done
  if cmp -s "$out/$arch-prefix-control.wasm" "$out/$arch-prefix-fused.wasm"; then
    echo "Expected the fused prefix build to change the validator." >&2
    exit 1
  fi
  engines="v8 wago"
  if [ "$arch" = arm64 ]; then engines="$engines jsc"; fi
  for engine in $engines; do
    (
      unset AS_SIMD_UTF8_SWAR_VALIDATION AS_SIMD_UTF8_PREFIX_PAIR
      # Preserve the historical ARM64 profile for its archived samples.
      if [ "$arch" = arm64 ]; then export AS_SIMD_UTF8_SWAR_VALIDATION=adaptive; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_SWAR_BOOLEAN_ZERO=0 \
        node_modules/.bin/asc "$base/source/direct-entry.ts" --config none --disable simd \
        --exportRuntime -O3 --transform ./transform -o "$out/$arch-prefix-$engine-default.wasm"
    )
    cmp "$out/$arch-prefix-fused.wasm" "$out/$arch-prefix-$engine-default.wasm"
  done
  node corpora/utf-as/packed-words/check.mjs "$base/$arch-direct-check.wasm" \
    "$out/$arch-prefix-control-check.wasm" "$out/$arch-prefix-fused-check.wasm"
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check \
    "$arch-plain" "$arch-prefix-control" "$arch-prefix-fused"
elif [ "$action" = lookback-build ]; then
  mkdir -p "$out"
  for profile in plain library; do
    cp "$base/$arch-$profile.wasm" "$out/$arch-$profile.wasm"
  done
  set -- "$base/$arch-direct-check.wasm"
  for mode in adaptive lookback2 lookback3 upper-pair classify; do
    profile=$mode
    if [ "$mode" = adaptive ]; then profile=lookback-control; fi
    for entry in direct scratch; do
      suffix=
      if [ "$entry" = scratch ]; then suffix=-check; fi
      artifact="$out/$arch-$profile$suffix.wasm"
      AS_SIMD_TARGET="$arch" AS_SIMD_SWAR_BOOLEAN_ZERO=0 AS_SIMD_UTF8_SWAR_VALIDATION="$mode" \
        AS_SIMD_UTF8_PREFIX_PAIR=1 node_modules/.bin/asc "$base/source/$entry-entry.ts" \
        --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$artifact"
      if [ "$entry" = scratch ]; then set -- "$@" "$artifact"; fi
    done
  done
  for profile in lookback2 lookback3 upper-pair classify; do
    if cmp -s "$out/$arch-lookback-control.wasm" "$out/$arch-$profile.wasm"; then
      echo "Unchanged UTF-8 validator for $profile." >&2
      exit 1
    fi
  done
  if [ "$arch" = arm64 ]; then
    for engine in v8 jsc wago; do
      case "$engine" in
        v8) selected=lookback2 ;;
        jsc) selected=lookback3 ;;
        wago) selected=upper-pair ;;
      esac
      (
        unset AS_SIMD_UTF8_SWAR_VALIDATION AS_SIMD_UTF8_PREFIX_PAIR AS_SIMD_SWAR_BOOLEAN_ZERO
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "$base/source/direct-entry.ts" \
          --config none --disable simd --exportRuntime -O3 --transform ./transform -o "$out/$arch-lookback-$engine-default.wasm"
      )
      cmp "$out/$arch-lookback-$engine-default.wasm" "$out/$arch-$selected.wasm"
    done
  fi
  node corpora/utf-as/packed-words/check.mjs "$@"
  AS_SIMD_UTF8_MANAGED_INPUT=1 node corpora/utf-as/validator/run.mjs "$out" "$payloads" check \
    "$arch-plain" "$arch-lookback-control" "$arch-lookback2" \
    "$arch-lookback3" "$arch-upper-pair" "$arch-classify"
elif [ "$action" = measure ] || [ "$action" = adaptive ] || [ "$action" = prefix ] || [ "$action" = lookback ] || [ "$action" = classify ]; then
  receipts="$out/results"
  if [ "$action" = adaptive ]; then receipts="$out/adaptive"; fi
  if [ "$action" = prefix ]; then receipts="$out/prefix"; fi
  if [ "$action" = lookback ]; then receipts="$out/lookback"; fi
  if [ "$action" = classify ]; then receipts="$out/classify"; fi
  mkdir -p "$receipts"
  export AS_SIMD_UTF8_ROUND_BYTES=16777216 AS_SIMD_UTF8_MANAGED_INPUT=1
  for order in forward reverse; do
    set -- "$arch-plain" "$arch-library" "$arch-sparse" "$arch-wide" \
      "$arch-edge" "$arch-short" "$arch-resume" "$arch-carry" "$arch-pairs"
    if [ "$action" = adaptive ]; then
      set -- "$arch-plain" "$arch-library" "$arch-sparse" "$arch-wide" \
        "$arch-short" "$arch-pairs" "$arch-adaptive" "$arch-adaptive-short"
    fi
    if [ "$action" = prefix ]; then
      set -- "$arch-plain" "$arch-library" "$arch-prefix-control" "$arch-prefix-fused"
    fi
    if [ "$action" = lookback ]; then
      set -- "$arch-plain" "$arch-library" "$arch-lookback-control" "$arch-lookback2" \
        "$arch-lookback3" "$arch-upper-pair"
    fi
    if [ "$action" = classify ]; then
      set -- "$arch-plain" "$arch-lookback-control" "$arch-lookback2" \
        "$arch-lookback3" "$arch-upper-pair" "$arch-classify"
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
