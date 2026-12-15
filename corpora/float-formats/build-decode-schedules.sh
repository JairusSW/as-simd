#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
arch=$(node -p 'process.arch')
root="$out/decode-schedules/$arch"
node transform/__tests__/upper-lanes.test.mjs
build() {
  input=$1 output=$2
  shift 2
  env "$@" node_modules/.bin/asc "$input" --config none --enable simd -O3 --exportRuntime \
    --transform ./transform -o "$output"
  wasm-tools validate --features all,-relaxed-simd "$output"
}
for engine in v8 jsc wago; do
  mkdir -p "$root/$engine"
  for mode in control upper narrow combined; do
    upper=0 narrow=0
    case "$mode" in upper|combined) upper=1 ;; esac
    case "$mode" in narrow|combined) narrow=1 ;; esac
    build corpora/float-formats/bench-decode.ts "$root/$engine/$mode.wasm" \
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UPPER_LANES="$upper" AS_SIMD_BF16_PREQUIET="$narrow"
  done
  if [ "$arch" = arm64 ]; then
    selected=combined
    if [ "$engine" = wago ]; then selected=narrow; fi
    build corpora/float-formats/bench-decode.ts "$root/$engine/default.wasm" \
      -u AS_SIMD_UPPER_LANES -u AS_SIMD_BF16_PREQUIET AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine"
    cmp "$root/$engine/default.wasm" "$root/$engine/$selected.wasm"
  fi
done
node corpora/float-formats/input.mjs "$out/decode-schedules-input.bin" bf16-encode
set --
for mode in upper narrow combined; do
  upper=0 narrow=0
  case "$mode" in upper|combined) upper=1 ;; esac
  case "$mode" in narrow|combined) narrow=1 ;; esac
  build corpora/float-formats/index.ts "$root/check-$mode.wasm" \
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 AS_SIMD_UPPER_LANES="$upper" AS_SIMD_BF16_PREQUIET="$narrow"
  set -- "$@" "$root/check-$mode.wasm"
done
node corpora/float-formats/check.mjs "$@"
node corpora/float-formats/check-mx.mjs "$@"
