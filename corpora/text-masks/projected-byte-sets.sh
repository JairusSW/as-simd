#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?verify, build or measure}
arch=${2:?arm64 or x64}
out="build/projected-byte-sets/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  verify|build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        hand=0
        projected=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          auto) projected=1 ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_PROJECT_BYTE_SETS="$projected" \
          node_modules/.bin/asc corpora/text-masks/projected-byte-sets.ts --config none --enable simd \
          --disable relaxed-simd -O3 --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      node corpora/text-masks/check-projected-byte-sets.mjs "$out/input.bin" "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" projected-byte-sets "$revision" auto
    done
    ;;
  *) exit 2 ;;
esac
