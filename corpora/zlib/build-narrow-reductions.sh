#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
suite=${2:-adler-narrow-reductions}
profiles='plain hand control mix-control vector-control mixed vector'
case "$suite" in
  adler-narrow-reductions) if [ "$arch" = arm64 ]; then profiles="$profiles default"; fi ;;
  adler-factor-weights) profiles='plain hand control mixed vector factor-mixed factor-vector' ;;
  *) exit 2 ;;
esac
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do (
    unset AS_SIMD_ADLER_SCHEDULE AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_PAIR_WEIGHTS AS_SIMD_ADLER_NARROW_REDUCTIONS
    export AS_SIMD_ADLER_FACTOR_WEIGHTS=0
    hand=0
    set -- --transform ./transform
    case "$profile" in
      plain) hand=1; set -- ;;
      hand) hand=3; set -- ;;
      control) if [ "$suite" = adler-narrow-reductions ]; then export AS_SIMD_ADLER_NARROW_REDUCTIONS=0; fi ;;
      mix-control|mixed|factor-mixed) export AS_SIMD_ADLER_SCHEDULE=mix4 ;;
      vector-control|vector|factor-vector) export AS_SIMD_ADLER_SCHEDULE=vec4 ;;
    esac
    if [ -n "${AS_SIMD_ADLER_SCHEDULE:-}" ]; then
      export AS_SIMD_ADLER_SCAN_GROUPS=1 AS_SIMD_ADLER_PAIR_WEIGHTS=1
      case "$profile" in
        mixed|vector|factor-mixed|factor-vector) export AS_SIMD_ADLER_NARROW_REDUCTIONS=1 ;;
        *) export AS_SIMD_ADLER_NARROW_REDUCTIONS=0 ;;
      esac
    fi
    case "$profile" in factor-*) export AS_SIMD_ADLER_FACTOR_WEIGHTS=1 ;; esac
    for entry in word-group encode; do
      file=$entry
      if [ "$entry" = word-group ]; then file=app; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "corpora/zlib/$entry.ts" \
        --config none --enable simd --exportRuntime -O3 --use "HAND=$hand" "$@" \
        -o "$out/$file-$profile.wasm" -t "$out/$file-$profile.wat"
      case "$profile" in
        mixed|vector|factor-mixed|factor-vector)
          rg -q 'loop .*as-simd-adler-group' "$out/$file-$profile.wat"
          rg -q 'i16x8.mul' "$out/$file-$profile.wat"
          ;;
      esac
      case "$profile" in
        factor-*) awk '
          /loop .*as-simd-adler-group/ { active = 1; multiplies = 0 }
          active && $1 == "i16x8.mul" { multiplies++ }
          /br_if .*as-simd-adler-group/ { if (!active || multiplies != 1) bad = 1; active = 0; loops++ }
          END { exit (bad || active || !loops) }
        ' "$out/$file-$profile.wat" ;;
      esac
    done
  ) done
  node corpora/zlib/check.mjs "$out" $profiles
  node corpora/zlib/check-adler-scan.mjs "$out" $profiles
  node corpora/zlib/check-fused.mjs mixed plain "$out"
  node corpora/zlib/check-fused.mjs vector plain "$out"
  if [ "$suite" = adler-factor-weights ]; then
    node corpora/zlib/check-fused.mjs factor-mixed plain "$out"
    node corpora/zlib/check-fused.mjs factor-vector plain "$out"
    (
      unset AS_SIMD_ADLER_SCHEDULE AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_PAIR_WEIGHTS AS_SIMD_ADLER_NARROW_REDUCTIONS
      unset AS_SIMD_ADLER_FACTOR_WEIGHTS
      selected=factor-vector
      if [ "$engine" = jsc ]; then
        selected=control
        if [ "$arch" = arm64 ]; then selected=mixed; fi
      fi
      for entry in word-group encode; do
        file=$entry
        if [ "$entry" = word-group ]; then file=app; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "corpora/zlib/$entry.ts" \
          --config none --enable simd --exportRuntime -O3 --use HAND=0 --transform ./transform \
          -o "$out/$file-default.wasm"
        cmp "$out/$file-default.wasm" "$out/$file-$selected.wasm"
      done
    )
  elif [ "$arch" = arm64 ]; then
    selected=vector
    if [ "$engine" = jsc ]; then selected=mixed; fi
    for file in app encode; do cmp "$out/$file-default.wasm" "$out/$file-$selected.wasm"; done
  fi
done
