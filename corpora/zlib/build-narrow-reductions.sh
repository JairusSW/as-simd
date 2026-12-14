#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
profiles='plain hand control mix-control vector-control mixed vector'
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="build/adler-narrow-reductions/$arch/$engine"
  mkdir -p "$out"
  for profile in $profiles; do (
    unset AS_SIMD_ADLER_SCHEDULE AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_PAIR_WEIGHTS AS_SIMD_ADLER_NARROW_REDUCTIONS
    hand=0
    set -- --transform ./transform
    case "$profile" in
      plain) hand=1; set -- ;;
      hand) hand=3; set -- ;;
      mix-control|mixed) export AS_SIMD_ADLER_SCHEDULE=mix4 ;;
      vector-control|vector) export AS_SIMD_ADLER_SCHEDULE=vec4 ;;
    esac
    if [ -n "${AS_SIMD_ADLER_SCHEDULE:-}" ]; then
      export AS_SIMD_ADLER_SCAN_GROUPS=1 AS_SIMD_ADLER_PAIR_WEIGHTS=1
      case "$profile" in mixed|vector) export AS_SIMD_ADLER_NARROW_REDUCTIONS=1 ;; esac
    fi
    for entry in word-group encode; do
      file=$entry
      if [ "$entry" = word-group ]; then file=app; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" "corpora/zlib/$entry.ts" \
        --config none --enable simd --exportRuntime -O3 --use "HAND=$hand" "$@" \
        -o "$out/$file-$profile.wasm" -t "$out/$file-$profile.wat"
      case "$profile" in
        mixed|vector)
          rg -q 'loop .*as-simd-adler-group' "$out/$file-$profile.wat"
          rg -q 'i16x8.mul' "$out/$file-$profile.wat"
          ;;
      esac
    done
  ) done
  node corpora/zlib/check.mjs "$out" $profiles
  node corpora/zlib/check-adler-scan.mjs "$out" $profiles
  node corpora/zlib/check-fused.mjs mixed plain "$out"
  node corpora/zlib/check-fused.mjs vector plain "$out"
done
