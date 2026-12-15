#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
fixture=${2:-native}
case "$fixture" in native|native-locals|native-ranges|native-bytes) ;; *) exit 2 ;; esac
for engine in v8 jsc wago; do
  out="build/word-indexed-stream/$fixture/$arch/$engine"
  mkdir -p "$out"
  for profile in plain hand control auto default; do
    source="corpora/word-indexed/$fixture.ts"
    indexed=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) source=corpora/word-indexed/native-hand.ts; set -- ;;
      auto) indexed=1 ;;
      default) indexed= ;;
    esac
    if [ "$fixture" = native-bytes ]; then
      unset AS_SIMD_NATIVE_BYTE_STRIDE
      if [ "$profile" = auto ]; then export AS_SIMD_NATIVE_BYTE_STRIDE=1; fi
    fi
    if [ -n "$indexed" ]; then
      set -- env AS_SIMD_NATIVE_INDEXED_STREAMS="$indexed" node_modules/.bin/asc "$@"
    else
      unset AS_SIMD_NATIVE_INDEXED_STREAMS
      set -- node_modules/.bin/asc "$@"
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$@" "$source" --config none --enable simd --exportRuntime -O3 \
      -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  node corpora/word-indexed/check.mjs "$out" native "$engine" "$arch" "$fixture"
  if [ "$fixture" = native-ranges ] || [ "$fixture" = native-bytes ]; then
    source=corpora/word-indexed/native-range-kernels.ts
    if [ "$fixture" = native-bytes ]; then source=corpora/word-indexed/native-byte-kernels.ts; fi
    node_modules/.bin/asc "$source" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
      -O3 -o "$out/range-plain.wasm"
    unset AS_SIMD_NATIVE_BYTE_STRIDE
    if [ "$fixture" = native-bytes ]; then export AS_SIMD_NATIVE_BYTE_STRIDE=1; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_NATIVE_INDEXED_STREAMS=1 \
      node_modules/.bin/asc "$source" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
        -O3 --transform ./transform -o "$out/range-auto.wasm"
    node corpora/word-indexed/check-ranges.mjs "$out/range-plain.wasm" "$out/range-auto.wasm" "$fixture"
  fi
done
