#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
suite=${2:-reverse-bulk}
case "$suite" in
  reverse-bulk|reverse-word-bulk) ;;
  *) exit 2 ;;
esac
for engine in v8 jsc wago; do
  out="build/$suite/$arch/$engine"
  mkdir -p "$out"
  for profile in plain control hand auto; do
    hand=0; reverse=0
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      hand) hand=1; set -- ;;
      auto) reverse=1 ;;
    esac
    simd=--enable
    if [ "$suite" = reverse-word-bulk ] && [ "$profile" != plain ]; then
      simd=--disable
      set -- --transform ./transform
    fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_REVERSE_BULK="$reverse" AS_SIMD_REVERSE_WORD_BULK="$reverse" \
      node_modules/.bin/asc corpora/bulk-memory/reverse.ts --config none "$simd" simd -O3 \
      --use "HAND=$hand" --exportRuntime "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
  done
  test "$(rg -c 'memory\.copy' "$out/auto.wat")" -eq 3
  controlFills=$(rg -c 'memory\.fill' "$out/control.wat")
  test "$(rg -c 'memory\.fill' "$out/auto.wat")" -eq "$((controlFills + 1))"
  if [ "$arch" = arm64 ]; then
    simd=--enable
    if [ "$suite" = reverse-word-bulk ]; then simd=--disable; fi
    (
      unset AS_SIMD_REVERSE_BULK AS_SIMD_REVERSE_WORD_BULK
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
        node_modules/.bin/asc corpora/bulk-memory/reverse.ts --config none "$simd" simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/default.wasm"
    )
    cmp "$out/default.wasm" "$out/auto.wasm"
  fi
  if [ "$suite" = reverse-word-bulk ]; then
    node corpora/bulk-memory/check-reverse.mjs --allocated "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/auto.wasm"
    wasm-tools validate --features all,-simd,-relaxed-simd "$out/auto.wasm"
    for reverse in 0 1; do
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_REVERSE_WORD_BULK="$reverse" \
        node_modules/.bin/asc corpora/bulk-memory/reverse-live.ts --config none --disable simd -O3 --use HAND=0 \
        --exportRuntime --transform ./transform -o "$out/live-$reverse.wasm"
    done
    node corpora/bulk-memory/check-reverse.mjs --allocated "$out/live-0.wasm" "$out/live-1.wasm"
  else
    node corpora/bulk-memory/check-reverse.mjs "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/auto.wasm"
  fi
done
