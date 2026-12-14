#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
arch=${AS_SIMD_TARGET:-$(node -p 'process.arch')}
asc=node_modules/.bin/asc
export AS_SIMD_MX_FP4_GROUP=0
verify_default() {
  backend=$1
  feature=$2
  runtime=$3
  root="$out/fp4-pairs-mx-scale-$backend"
  expected="$root-1/$runtime/prior.wasm"
  if [ "$backend" = simd ]; then
    mode=1
    if [ "$runtime" = jsc ]; then mode=3; fi
    expected="$root-$mode/$runtime/packed.wasm"
  fi
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$runtime" env -u AS_SIMD_MX_FP4_SCALE \
    "$asc" corpora/float-formats/bench-fp4-dot.ts --config none "$feature" simd \
    --transform ./transform --exportRuntime -O3 -o "$root-1/$runtime/default.wasm"
  cmp "$expected" "$root-1/$runtime/default.wasm"
}
if [ "${1:-}" = verify-default ]; then
  for runtime in v8 jsc wago; do
    verify_default simd --enable "$runtime"
    verify_default swar --disable "$runtime"
  done
  exit
fi
build() {
  mode=$1
  feature=$2
  engine=$3
  source=$4
  output=$5
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MX_FP4_SCALE="$mode" \
    "$asc" "corpora/float-formats/$source.ts" --config none "$feature" simd \
    --transform ./transform --exportRuntime -O3 -o "$output"
}
for backend in simd swar; do
  feature=--enable
  validation=all,-relaxed-simd
  if [ "$backend" = swar ]; then
    feature=--disable
    validation=all,-simd,-relaxed-simd
  fi
  control="$out/fp4-pairs-mx-scale-$backend-1"
  for runtime in v8 jsc wago; do
    mkdir -p "$control/$runtime"
    build 0 "$feature" "$runtime" bench-fp4-dot "$control/$runtime/prior.wasm"
    for mode in 1 2 3; do
      dir="$out/fp4-pairs-mx-scale-$backend-$mode/$runtime"
      mkdir -p "$dir"
      if [ "$mode" != 1 ]; then cp "$control/$runtime/prior.wasm" "$dir/prior.wasm"; fi
      build "$mode" "$feature" "$runtime" bench-fp4-dot "$dir/packed.wasm"
      for name in prior packed; do wasm-tools validate --features "$validation" "$dir/$name.wasm"; done
      if cmp -s "$dir/prior.wasm" "$dir/packed.wasm"; then
        echo "Expected MXFP4 scaling mode $mode to change the $backend module for $runtime" >&2
        exit 1
      fi
      if [ "$runtime" = wago ]; then
        build "$mode" "$feature" "$runtime" index "$dir/check.wasm"
        wasm-tools validate --features "$validation" "$dir/check.wasm"
        node corpora/float-formats/check-mx.mjs "$dir/check.wasm"
      fi
    done
    if [ "$arch" = arm64 ]; then
      verify_default "$backend" "$feature" "$runtime"
    fi
    if [ "$backend" = simd ]; then
      plain="$out/fp4-pairs-mx-scale-plain/$runtime"
      mkdir -p "$plain"
      "$asc" corpora/float-formats/bench-fp4-dot.ts --config none --enable simd \
        --exportRuntime -O3 -o "$plain/prior.wasm"
      cp "$control/$runtime/packed.wasm" "$plain/packed.wasm"
    fi
  done
done
for size in 65536 1048576; do
  node corpora/float-formats/input.mjs "$out/fp4-pairs-input-$size.bin" fp4-pairs "$size"
done
