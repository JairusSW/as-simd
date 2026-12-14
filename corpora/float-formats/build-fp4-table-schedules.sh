#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
if [ "${1:-}" = verify-default ]; then
  root="$out/fp4-pairs-sign-fold"
  for engine in v8 jsc wago; do
    env -u AS_SIMD_FP4_TABLE AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_MX_FP4_GROUP=0 \
      node_modules/.bin/asc corpora/float-formats/bench-fp4-dot.ts --config none --disable simd \
        -O3 --transform ./transform --exportRuntime -o "$root/default-$engine.wasm"
    cmp "$root/packed.wasm" "$root/default-$engine.wasm"
  done
  exit
fi
build() {
  mode=$1
  entry=$2
  shift 2
  AS_SIMD_FP4_TABLE="$mode" AS_SIMD_MX_FP4_GROUP=0 node_modules/.bin/asc "corpora/float-formats/$entry.ts" \
    --config none --disable simd -O3 --transform ./transform --exportRuntime "$@"
}
for candidate in radix sign-fold; do
  root="$out/fp4-pairs-$candidate"
  mkdir -p "$root"
  build 0 bench-fp4-dot -o "$root/prior.wasm"
  build "$candidate" bench-fp4-dot -o "$root/packed.wasm" -t "$root/packed.wat"
  build "$candidate" index -o "$root/check.wasm"
  if [ "$candidate" = radix ]; then rg -q 'i64\.mul$' "$root/packed.wat"; fi
  if cmp -s "$root/prior.wasm" "$root/packed.wasm"; then
    echo "Expected $candidate lowering to change the SIMD-free FP4 kernels" >&2
    exit 1
  fi
  for mode in compact direct; do
    dir="$root-$mode"
    mkdir -p "$dir"
    build "$mode" bench-fp4-dot -o "$dir/prior.wasm"
    cp "$root/packed.wasm" "$dir/packed.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$dir/prior.wasm"
  done
  for mode in prior packed check; do
    wasm-tools validate --features all,-simd,-relaxed-simd "$root/$mode.wasm"
  done
  AS_SIMD_FLOAT_VECTORS="$root/conversions.json" node corpora/float-formats/check.mjs "$root/check.wasm"
  AS_SIMD_MX_VECTORS="$root/mx-conversions.json" node corpora/float-formats/check-mx.mjs "$root/check.wasm"
  node corpora/float-formats/check-fp4-pairs.mjs "$root/check.wasm"
done
for size in 65536 1048576; do
  node corpora/float-formats/input.mjs "$out/fp4-pairs-input-$size.bin" fp4-pairs "$size"
done
