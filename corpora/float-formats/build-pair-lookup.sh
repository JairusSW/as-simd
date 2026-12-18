#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/float-formats
arch=${1:-$(node -p 'process.arch')}
root="$out/pair-lookup/$arch"
build() (
  input=$1 output=$2 feature=$3 engine=$4 pairs=$5
  shift 5
  case "$pairs" in
    default) unset AS_SIMD_COMPACT_DECODE_PAIRS ;;
    *) export AS_SIMD_COMPACT_DECODE_PAIRS="$pairs" ;;
  esac
  AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
    node_modules/.bin/asc "$input" --config none "$feature" simd -O3 --exportRuntime --transform ./transform "$@" -o "$output"
  if [ "$feature" = --disable ]; then
    wasm-tools validate --features all,-simd,-relaxed-simd "$output"
  fi
)
for engine in v8 jsc wago; do
  dir="$root/$engine"
  mkdir -p "$dir"
  build corpora/float-formats/bench-pair-decode.ts "$dir/prior.wasm" --disable "$engine" 0
  build corpora/float-formats/bench-pair-decode.ts "$dir/packed.wasm" --disable "$engine" all
  if cmp -s "$dir/prior.wasm" "$dir/packed.wasm"; then exit 1; fi
  build corpora/float-formats/bench-pair-decode.ts "$dir/selected.wasm" --disable "$engine" default
  build corpora/float-formats/bench-pair-decode.ts "$dir/fp4.wasm" --disable "$engine" fp4
  for mode in signed signed-padded; do
    build corpora/float-formats/bench-pair-decode.ts "$dir/$mode.wasm" --disable "$engine" "$mode"
    if cmp -s "$dir/fp4.wasm" "$dir/$mode.wasm"; then exit 1; fi
  done
  # Keep the module name used by the original FP4-only default receipts.
  if [ "$arch" = arm64 ]; then
    cp "$dir/fp4.wasm" "$dir/default.wasm"
    if cmp -s "$dir/prior.wasm" "$dir/default.wasm"; then exit 1; fi
    case "$engine" in
      v8) cmp "$dir/selected.wasm" "$dir/signed-padded.wasm" ;;
      *) cmp "$dir/selected.wasm" "$dir/signed.wasm" ;;
    esac
  elif [ "$arch" = x64 ]; then
    cp "$dir/selected.wasm" "$dir/default.wasm"
    cmp "$dir/selected.wasm" "$dir/signed-padded.wasm"
    input=corpora/float-formats/bench-pair-decode.ts
    node_modules/.bin/asc "$input" --config none --enable simd -O3 --exportRuntime -o "$dir/plain.wasm"
    (
      export AS_SIMD_COMPACT_INTEGER_DECODE=0
      build "$input" "$dir/native.wasm" --enable "$engine" default
      build "$input" "$dir/grouped.wasm" --enable "$engine" default --use AS_SIMD_COMPACT_GROUP_DECODE=1
      build corpora/float-formats/bench-pair-decode-hand.ts "$dir/hand.wasm" --enable "$engine" default
    )
    (
      unset AS_SIMD_COMPACT_INTEGER_DECODE
      build "$input" "$dir/integer.wasm" --enable "$engine" default
    )
    if cmp -s "$dir/native.wasm" "$dir/integer.wasm"; then
      printf '%s\n' "Expected the integer SIMD decoder for $engine" >&2
      exit 1
    fi
  else
    cp "$dir/prior.wasm" "$dir/default.wasm"
    cmp "$dir/selected.wasm" "$dir/prior.wasm"
  fi
done
for mode in 0 all default signed signed-padded; do
  build corpora/float-formats/index.ts "$root/check-$mode.wasm" --disable v8 "$mode"
  build corpora/float-formats/bench-pair-decode.ts "$root/check-native-$mode.wasm" --enable v8 "$mode"
  if [ "$mode" != 0 ]; then
    cmp "$root/check-native-0.wasm" "$root/check-native-$mode.wasm"
  fi
done
for mode in all default signed signed-padded; do
  node corpora/float-formats/check-pair-decode.mjs "$root/check-0.wasm" "$root/check-$mode.wasm"
  node corpora/float-formats/check.mjs "$root/check-$mode.wasm"
  node corpora/float-formats/check-mx.mjs "$root/check-$mode.wasm"
done
if [ "$arch" = x64 ]; then
  input=corpora/float-formats/index.ts
  (
    export AS_SIMD_COMPACT_INTEGER_DECODE=0
    build "$input" "$root/check-simd-prior.wasm" --enable v8 default
  )
  (
    unset AS_SIMD_COMPACT_INTEGER_DECODE
    build "$input" "$root/check-simd-integer.wasm" --enable v8 default
  )
  wasm-tools validate --features all,-relaxed-simd "$root/check-simd-integer.wasm"
  node corpora/float-formats/check-pair-decode.mjs "$root/check-simd-prior.wasm" "$root/check-simd-integer.wasm"
  node corpora/float-formats/check.mjs "$root/check-simd-integer.wasm"
  node corpora/float-formats/check-mx.mjs "$root/check-simd-integer.wasm"
fi
node corpora/float-formats/input.mjs "$out/pair-lookup-input.bin" pair-lookup
node corpora/float-formats/check-palette-pairs.mjs
