#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
arch=${1:-$(node -p 'process.arch')}
root="$out/pair-lookup/$arch"
build() {
  input=$1 output=$2 feature=$3 engine=$4 pairs=$5
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_COMPACT_DECODE_PAIRS="$pairs" \
    node_modules/.bin/asc "$input" --config none "$feature" simd -O3 --exportRuntime --transform ./transform -o "$output"
  if [ "$feature" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$output"
  fi
}
for engine in v8 jsc wago; do
  dir="$root/$engine"
  mkdir -p "$dir"
  build corpora/float-formats/bench-pair-decode.ts "$dir/prior.wasm" --disable "$engine" 0
  build corpora/float-formats/bench-pair-decode.ts "$dir/packed.wasm" --disable "$engine" all
  if cmp -s "$dir/prior.wasm" "$dir/packed.wasm"; then exit 1; fi
done
for mode in 0 all; do
  build corpora/float-formats/index.ts "$root/check-$mode.wasm" --disable v8 "$mode"
  build corpora/float-formats/bench-pair-decode.ts "$root/check-native-$mode.wasm" --enable v8 "$mode"
done
cmp "$root/check-native-0.wasm" "$root/check-native-all.wasm"
node corpora/float-formats/check-pair-decode.mjs "$root/check-0.wasm" "$root/check-all.wasm"
node corpora/float-formats/check.mjs "$root/check-all.wasm"
node corpora/float-formats/check-mx.mjs "$root/check-all.wasm"
node corpora/float-formats/input.mjs "$out/pair-lookup-input.bin" pair-lookup
