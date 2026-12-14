#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
root=build/horizontal-extrema-swar
if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then root="$root-indexed"; fi
if [ "$action" = build ]; then
  for engine in v8 jsc wago; do
    out="$root/$arch/$engine"
    mkdir -p "$out"
    for mode in plain simd control hand packed banks scalar32 direct direct32; do
      set -- --disable simd --transform ./transform
      src=index
      schedule=$mode
      case "$mode" in
        plain) set -- --enable simd; schedule=0 ;;
        simd) set -- --enable simd --transform ./transform; schedule=0 ;;
        control) schedule=0 ;;
        hand) set -- --disable simd; src=word-hand; schedule=0 ;;
      esac
      if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then set -- "$@" --use INDEXED=1; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_WORD_HORIZONTAL_EXTREMA="$schedule" \
        node_modules/.bin/asc "corpora/horizontal-extrema/$src.ts" --config none "$@" -O3 --exportRuntime \
          --use HAND=0 -o "$out/$mode.wasm"
      case "$mode" in
        plain|simd) ;;
        *) wasm-tools validate --features all,-simd,-relaxed-simd "$out/$mode.wasm" ;;
      esac
      if [ "$schedule" != 0 ] && cmp -s "$out/$mode.wasm" "$out/control.wasm"; then
        echo "$engine/$mode produced no rewrite" >&2
        exit 1
      fi
    done
    node corpora/horizontal-extrema/check.mjs "$out/"*.wasm
    node corpora/byte-windows/check-native.mjs "$out/plain.wasm" "$out/hand.wasm" "$out/direct.wasm" "$out/direct32.wasm"
  done
  exit
fi

if [ "$action" = verify-default ]; then
  test "$arch" = arm64
  for engine in v8 jsc wago; do
    out="$root/$arch/$engine"
    set --
    if [ "${AS_SIMD_EXTREMA_INDEXED:-0}" = 1 ]; then set -- --use INDEXED=1; fi
    env -u AS_SIMD_WORD_HORIZONTAL_EXTREMA AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/horizontal-extrema/index.ts --config none --disable simd -O3 --exportRuntime \
        --use HAND=0 "$@" --transform ./transform -o "$out/default.wasm"
    cmp "$out/direct32.wasm" "$out/default.wasm"
  done
  exit
fi

input=${3:?payload}
runner=${4:?Wago runner}
out="$root/results"
mkdir -p "$out"
for size in ${AS_SIMD_EXTREMA_SIZES:-512 65536 1048576}; do
  if [ "$action" = check ]; then
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" check \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 horizontal-extrema-swar
    continue
  fi
  test "$action" = measure
  for order in forward reverse; do
    for runtime in node bun; do
      engine=v8
      if [ "$runtime" = bun ]; then engine=jsc; fi
      dir="$root/$arch/$engine"
      for mode in packed banks scalar32 direct direct32 direct32-plain direct32-hand direct32-simd; do
        base=control
        candidate=$mode
        case "$mode" in
          direct32-*) base=${mode#direct32-}; candidate=direct32 ;;
        esac
        if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
        "$runtime" corpora/applications/run.mjs "$dir/$1.wasm" "$dir/$2.wasm" "$input" "$size" 4194304 \
          > "$out/$arch-horizontal-extrema-swar-$mode-$runtime-$order-$size.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" "$order" \
      227dfd64ddb3760ae8547eb69a27da38c6cd8676 horizontal-extrema-swar \
      > "$out/$arch-horizontal-extrema-swar-wago-$order-$size.jsonl"
  done
done
