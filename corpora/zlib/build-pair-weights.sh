#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-adler-pair-weights}
asc=node_modules/.bin/asc
unset AS_SIMD_ADLER_SCHEDULE
export AS_SIMD_ADLER_GP_PAIR_WEIGHTS=0
export AS_SIMD_ADLER_NARROW_REDUCTIONS=0
case "$suite" in
  adler-pair-weights|adler-scan) ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  if [ "$suite" = adler-scan ]; then
    for profile in plain hand control auto; do
      hand=0; scan=0
      set -- --transform ./transform
      case "$profile" in
        plain) hand=1; set -- ;;
        hand) hand=3; set -- ;;
        auto) scan=1 ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ADLER_SCAN_GROUPS="$scan" \
        AS_SIMD_ADLER_PAIR_WEIGHTS=1 AS_SIMD_WEIGHTED_BYTES=1 \
        "$asc" corpora/zlib/checksum.ts --config none --enable simd --exportRuntime -O3 \
        --use "HAND=$hand" "$@" -o "$out/app-$profile.wasm" -t "$out/app-$profile.wat"
    done
    rg -q 'loop \$[^ ]*as-simd-adler-group$' "$out/app-auto.wat"
    (
      unset AS_SIMD_ADLER_SCAN_GROUPS AS_SIMD_ADLER_PAIR_WEIGHTS AS_SIMD_WEIGHTED_BYTES
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        "$asc" corpora/zlib/checksum.ts --config none --enable simd --exportRuntime -O3 \
        --use HAND=0 --transform ./transform -o "$out/app-default.wasm"
    )
    default=control
    case "$arch-$engine" in arm64-v8|arm64-jsc) default=auto;; esac
    cmp "$out/app-default.wasm" "$out/app-$default.wasm"
    node corpora/zlib/check-adler-scan.mjs "$out"
    continue
  fi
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
