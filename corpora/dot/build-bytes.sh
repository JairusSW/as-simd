#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
asc=node_modules/.bin/asc
for engine in v8 jsc wago; do
  out="build/byte-dots/$arch/$engine"
  mkdir -p "$out"
  for mode in plain control hand auto; do
    set --
    case "$mode" in
      hand) set -- --use AS_SIMD_HAND_BYTE_DOT=1 ;;
      control|auto) set -- --transform ./transform ;;
    esac
    dot=0
    if [ "$mode" = auto ]; then dot=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_BYTE_DOT="$dot" \
      "$asc" corpora/dot/bytes.ts --config none --enable simd --enable relaxed-simd -O3 \
        --exportRuntime "$@" -o "$out/dot-$mode.wasm" -t "$out/dot-$mode.wat"
  done
  if cmp -s "$out/dot-control.wasm" "$out/dot-auto.wasm"; then
    echo "Expected exact byte-dot lowering on $arch/$engine" >&2
    exit 1
  fi
  node corpora/dot/check-bytes.mjs "$out"/dot-*.wasm
  node corpora/stream-order/traps.mjs "$out/dot-plain.wasm" "$out/dot-control.wasm" "$out/dot-auto.wasm" "$out/dot-hand.wasm"

  for mode in plain hand control weights both; do
    hand=0
    set -- --transform ./transform
    case "$mode" in
      plain) set -- ;;
      hand) set --; hand=1 ;;
    esac
    for entry in app encode; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_ADLER_BYTE_DOT="$mode" \
        "$asc" "corpora/zlib/$entry.ts" --config none --enable simd --enable relaxed-simd -O3 \
        --exportRuntime --use "HAND=$hand" "$@" -o "$out/$entry-$mode.wasm"
    done
    node corpora/zlib/check-fused.mjs "$mode" plain "$out"
  done
  for mode in weights both; do
    if cmp -s "$out/app-control.wasm" "$out/app-$mode.wasm"; then
      echo "Expected Adler-32 byte dots on $arch/$engine" >&2
      exit 1
    fi
  done
  (
    unset AS_SIMD_BYTE_DOT AS_SIMD_ADLER_BYTE_DOT
    export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    "$asc" corpora/dot/bytes.ts --config none --enable simd --enable relaxed-simd -O3 \
      --exportRuntime --transform ./transform -o "$out/dot-default.wasm"
    "$asc" corpora/zlib/app.ts --config none --enable simd --enable relaxed-simd -O3 \
      --exportRuntime --use HAND=0 --transform ./transform -o "$out/app-default.wasm"
  )
  dot=control
  adler=control
  if [ "$arch" = arm64 ] || [ "$engine" != wago ]; then
    dot=auto
    adler=weights
    if [ "$engine" = jsc ]; then adler=both; fi
  fi
  cmp "$out/dot-default.wasm" "$out/dot-$dot.wasm"
  cmp "$out/app-default.wasm" "$out/app-$adler.wasm"
done
