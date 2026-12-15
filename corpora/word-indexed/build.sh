#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:-arm64}
root=build/word-indexed-stream
ordered=${2:-0}
fixture=index
namedMulti=0
case "$ordered" in
  1) root="$root/ordered" ;;
  locals) root="$root/locals"; fixture=swar-locals; ordered=1 ;;
  multi) root="$root/multi"; fixture=native-locals; ordered=1; namedMulti=1 ;;
  ranges) root="$root/ranges"; fixture=native-ranges; ordered=1; namedMulti=1 ;;
  bytes) root="$root/swar-bytes"; fixture=native-bytes; ordered=1; namedMulti=1 ;;
  0) ;;
  *) exit 2 ;;
esac
if [ "$namedMulti" = 1 ]; then unset AS_SIMD_WORD_INDEXED_MULTI; fi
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
      hand)
        source=corpora/word-indexed/hand.ts
        if [ "$namedMulti" = 1 ]; then source=corpora/word-indexed/native-hand.ts; fi
        feature=--enable
        set --
        ;;
      control)
        indexed="$ordered"
        if [ "$fixture" = swar-locals ]; then indexed=0; fi
        if [ "$fixture" = native-ranges ]; then indexed=0; fi
        if [ "$namedMulti" = 1 ]; then tail=1; fi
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
    if [ "$namedMulti" = 1 ] && [ "$profile" = control ]; then
      set -- env AS_SIMD_WORD_INDEXED_MULTI=0 "$@"
    fi
    if [ "$fixture" = native-bytes ]; then
      case "$profile" in
        auto) set -- env AS_SIMD_WORD_BYTE_STRIDE=1 "$@" ;;
        default) unset AS_SIMD_WORD_BYTE_STRIDE ;;
        *) set -- env AS_SIMD_WORD_BYTE_STRIDE=0 "$@" ;;
      esac
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      "$@" "$source" --config none "$feature" simd --exportRuntime -O3 \
      -o "$out/$profile.wasm" -t "$out/$profile.wat"
    if [ "$feature" = --disable ]; then wasm-tools validate --features all,-simd,-relaxed-simd "$out/$profile.wasm"; fi
  done
  test "$(rg -c '^ *(block .*UnaryStream[0-9]+\||\(func .*UnaryStream[0-9]+ \(param)' "$out/auto.wat")" = 3
  test "$(rg -c '^ *(block .*FloatStream[0-9]+\||\(func .*FloatStream[0-9]+ \(param)' "$out/auto.wat")" = 2
  if [ "$fixture" != native-bytes ]; then
    magnitude=2
    if [ "$engine" = v8 ] || [ "$fixture" != index ]; then magnitude=3; fi
    test "$(rg -c '^ *(block .*UnaryStream[0-9]+\||\(func .*UnaryStream[0-9]+ \(param)' "$out/default.wat")" = "$magnitude"
    test "$(rg -c '^ *(block .*FloatStream[0-9]+\||\(func .*FloatStream[0-9]+ \(param)' "$out/default.wat")" = 2
  fi
  if [ "$fixture" = swar-locals ] && [ "$arch" = arm64 ]; then cmp "$out/auto.wasm" "$out/default.wasm"; fi
  if [ "$namedMulti" = 1 ]; then
    test "$(rg -c '^ *(block .*MultiWordStream[0-9]+\||\(func .*MultiWordStream[0-9]+ \(param)' "$out/auto.wat")" = 3
    if rg -q 'MultiWordStream[0-9]+' "$out/control.wat"; then exit 1; fi
    if [ "$arch" = arm64 ]; then cmp "$out/auto.wasm" "$out/default.wasm"; fi
  fi
  node corpora/word-indexed/check.mjs "$out" "$engine" "$ordered" "$arch" "$fixture"
  if [ "$fixture" = native-ranges ] || [ "$fixture" = native-bytes ]; then
    source=corpora/word-indexed/native-range-kernels.ts
    tails='0 1 default bulk no-bulk'
    if [ "$fixture" = native-bytes ]; then
      source=corpora/word-indexed/native-byte-kernels.ts
      tails='0 1'
    fi
    node_modules/.bin/asc "$source" --config none --enable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
      -O3 -o "$out/range-plain.wasm"
    for tail in $tails; do
      feature=
      if [ "$tail" != 0 ] && [ "$tail" != 1 ]; then
        if [ "$arch" != arm64 ]; then continue; fi
        set -- env -u AS_SIMD_WORD_INDEXED_STREAMS -u AS_SIMD_WORD_INDEXED_TAIL
        case "$tail" in
          default) set -- "$@" AS_SIMD_WORD_EQUAL_INPUTS=0 ;;
          bulk) set -- "$@" AS_SIMD_WORD_EQUAL_INPUTS=1; feature=--enable ;;
          no-bulk) set -- "$@" AS_SIMD_WORD_EQUAL_INPUTS=1; feature=--disable ;;
        esac
      else
        set -- env AS_SIMD_WORD_INDEXED_STREAMS=1 AS_SIMD_WORD_INDEXED_TAIL="$tail"
      fi
      if [ "$fixture" = native-bytes ]; then set -- "$@" AS_SIMD_WORD_BYTE_STRIDE=1; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$@" \
        node_modules/.bin/asc "$source" --config none --disable simd --runtime stub --initialMemory 8 --maximumMemory 8 \
          ${feature:+$feature bulk-memory} -O3 --transform ./transform -o "$out/range-swar-$tail.wasm" -t "$out/range-swar-$tail.wat"
      validation=all,-simd,-relaxed-simd
      if [ "$tail" = no-bulk ]; then validation="$validation,-bulk-memory"; fi
      wasm-tools validate --features "$validation" "$out/range-swar-$tail.wasm"
      node corpora/word-indexed/check-ranges.mjs "$out/range-plain.wasm" "$out/range-swar-$tail.wasm" "$fixture"
      multi=8
      if [ "$fixture" = native-bytes ]; then multi=3; fi
      test "$(rg -c '^ *(block .*MultiWordStream[0-9]+\||\(func .*MultiWordStream[0-9]+ \(param)' "$out/range-swar-$tail.wat")" = "$multi"
    done
  fi
done
