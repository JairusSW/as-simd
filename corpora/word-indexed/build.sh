#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=build/word-indexed-stream
ordered=${2:-0}
fixture=index
case "$ordered" in
  1) root="$root/ordered" ;;
  locals) root="$root/locals"; fixture=swar-locals; ordered=1 ;;
  0) ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="$root/$arch/$engine"
  mkdir -p "$out"
  for profile in plain hand control auto default; do
    source="corpora/word-indexed/$fixture.ts"
    feature=--disable
    indexed=0
    tail=0
    set -- --transform ./transform
    case "$profile" in
      plain) feature=--enable; set -- ;;
      hand) source=corpora/word-indexed/hand.ts; feature=--enable; set -- ;;
      control)
        indexed="$ordered"
        if [ "$fixture" = swar-locals ]; then indexed=0; fi
        ;;
      auto) indexed=1; tail="$ordered" ;;
      default) indexed=; tail= ;;
    esac
    if [ -n "$indexed" ]; then
      set -- env AS_SIMD_WORD_INDEXED_STREAMS="$indexed" node_modules/.bin/asc "$@"
    else
      unset AS_SIMD_WORD_INDEXED_STREAMS
      set -- node_modules/.bin/asc "$@"
    fi
    if [ -n "$tail" ]; then
      set -- env AS_SIMD_WORD_INDEXED_TAIL="$tail" "$@"
    else
      unset AS_SIMD_WORD_INDEXED_TAIL
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$@" "$source" --config none "$feature" simd --exportRuntime -O3 \
      -o "$out/$profile.wasm" -t "$out/$profile.wat"
    if [ "$feature" = --disable ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"; fi
  done
  test "$(rg -c '^ *(block .*UnaryStream[0-9]+\||\(func .*UnaryStream[0-9]+ \(param)' "$out/auto.wat")" = 3
  test "$(rg -c '^ *(block .*FloatStream[0-9]+\||\(func .*FloatStream[0-9]+ \(param)' "$out/auto.wat")" = 2
  magnitude=2
  if [ "$engine" = v8 ] || [ "$fixture" = swar-locals ]; then magnitude=3; fi
  test "$(rg -c '^ *(block .*UnaryStream[0-9]+\||\(func .*UnaryStream[0-9]+ \(param)' "$out/default.wat")" = "$magnitude"
  test "$(rg -c '^ *(block .*FloatStream[0-9]+\||\(func .*FloatStream[0-9]+ \(param)' "$out/default.wat")" = 2
  if [ "$fixture" = swar-locals ] && [ "$arch" = arm64 ]; then cmp "$out/auto.wasm" "$out/default.wasm"; fi
  node corpora/word-indexed/check.mjs "$out" "$engine" "$ordered" "$arch" "$fixture"
done
