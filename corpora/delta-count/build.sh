#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root=${AS_SIMD_DELTA_DIR:-build/delta-count}
arch=${AS_SIMD_DELTA_TARGET:-arm64}
for engine in ${AS_SIMD_DELTA_ENGINES:-v8 jsc wago}; do
  out="$root/$engine"
  mkdir -p "$out"
  expected=staged
  case "$arch/$engine" in
    arm64/v8) expected=extract ;;
    arm64/jsc|x64/wago) expected=narrow ;;
    x64/v8) expected=narrow-gp8 ;;
    x64/jsc) expected=narrow8 ;;
  esac
  profiles="plain control hand ordered staged shared"
  if [ "${AS_SIMD_DELTA_PACKED:-0}" = 1 ]; then
    profiles="$profiles staged8 narrow narrow8 narrow-gp8"
  elif [ "${AS_SIMD_DELTA_MIXED:-0}" = 1 ]; then
    profiles="$profiles staged8 mixed mixed8 extract"
  fi
  if [ "${AS_SIMD_DELTA_VERIFY_DEFAULT:-0}" = 1 ]; then
    case " $profiles " in *" $expected "*) ;; *) profiles="$profiles $expected" ;; esac
  fi
  for profile in $profiles; do
    source=corpora/delta-count/index.ts
    schedule=0
    set --
    case "$profile" in
      control) set -- --transform ./transform ;;
      hand) source=corpora/delta-count/hand.ts ;;
      ordered|staged|staged8|mixed|mixed8|extract|narrow|narrow8|narrow-gp8) schedule=$profile; set -- --transform ./transform ;;
      shared) schedule=ordered; set -- --transform ./transform --enable threads --sharedMemory --maximumMemory 128 ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_DELTA_COUNT=$schedule \
      node_modules/.bin/asc "$source" --config none -O3 --enable simd --exportRuntime "$@" \
      -o "$out/$profile.wasm" -t "$out/$profile.wat"
    wasm-tools validate "$out/$profile.wasm"
    case "$profile" in
      ordered|staged|staged8|mixed|mixed8|extract|narrow|narrow8|narrow-gp8)
        test "$(rg -c 'loop .*as-simd-delta-count' "$out/$profile.wat")" = 2 ;;
      *) if rg -q 'loop .*as-simd-delta-count' "$out/$profile.wat"; then exit 1; fi ;;
    esac
  done
  if [ "${AS_SIMD_DELTA_VERIFY_DEFAULT:-0}" = 1 ]; then
    env -u AS_SIMD_DELTA_COUNT AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
      node_modules/.bin/asc corpora/delta-count/index.ts --config none -O3 --enable simd --exportRuntime \
      --transform ./transform -o "$out/default.wasm"
    cmp "$out/$expected.wasm" "$out/default.wasm"
  fi
  node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/hand.wasm" "$out/ordered.wasm" "$out/staged.wasm"
done
