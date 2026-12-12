#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
asc=node_modules/.bin/asc
unset AS_SIMD_ADLER_SCHEDULE
for engine in v8 jsc wago; do
  out="build/adler-pair-weights/$arch/$engine"
  mkdir -p "$out"
  for entry in app encode; do
    "$asc" "corpora/zlib/$entry.ts" --config none --enable simd --exportRuntime -O3 \
      --use HAND=0 -o "$out/$entry-plain.wasm"
    for weights in 0 1; do
      variant=control
      if [ "$weights" = 1 ]; then variant=auto; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ADLER_PAIR_WEIGHTS="$weights" \
        "$asc" "corpora/zlib/$entry.ts" --config none --enable simd --exportRuntime -O3 \
        --use HAND=0 --transform ./transform -o "$out/$entry-$variant.wasm" -t "$out/$entry-$variant.wat"
      rg -q 'loop \$[^ ]*as-simd-adler-group$' "$out/$entry-$variant.wat"
    done
    if cmp -s "$out/$entry-control.wasm" "$out/$entry-auto.wasm"; then
      echo "Expected a different grouped Adler schedule for $arch/$engine/$entry" >&2
      exit 1
    fi
  done
  (
    unset AS_SIMD_ADLER_PAIR_WEIGHTS
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$asc" corpora/zlib/app.ts \
      --config none --enable simd --exportRuntime -O3 --use HAND=0 --transform ./transform \
      -o "$out/app-default.wasm"
  )
  default=control
  case "$arch-$engine" in arm64-v8|arm64-jsc) default=auto;; esac
  cmp "$out/app-default.wasm" "$out/app-$default.wasm"
  node corpora/zlib/check-fused.mjs control plain "$out"
  node corpora/zlib/check-fused.mjs auto plain "$out"
done
