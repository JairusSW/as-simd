#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?verify, build, verify-selected or measure}
arch=${2:?arm64 or x64}
suite="float-blend"
bytes=0
if [ "${AS_SIMD_BYTE_BLEND_CORPUS:-0}" = 1 ]; then suite="byte-float-blend"; bytes=1; fi
out="build/$suite/$arch"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  verify|build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand half-up ceil; do
        schedule=0
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          half-up|ceil) schedule=$profile ;;
        esac
        (
          export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_DYADIC_FLOAT=1 AS_SIMD_FLOAT_BLEND="$schedule"
          export AS_SIMD_BYTE_FLOAT_BLEND="$bytes"
          if [ "$bytes" = 1 ] && [ "$profile" = control ]; then
            unset AS_SIMD_FLOAT_BLEND
            export AS_SIMD_BYTE_FLOAT_BLEND=expose
          fi
          node_modules/.bin/asc "corpora/bit-select/$suite.ts" --config none --enable simd \
            --disable relaxed-simd -O3 --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
      done
      if [ "$bytes" = 1 ]; then
        rg -q 'i16x8\.avgr_u' "$dir/control.wat"
      else
        rg -q 'i32x4\.extend_low_i16x8_' "$dir/control.wat"
      fi
      if rg -q 'f32x4\.' "$dir/control.wat"; then
        echo "The control did not lower to widened integer lanes in $arch/$engine" >&2
        exit 1
      fi
      set -- "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/half-up.wasm" "$dir/ceil.wasm"
      node corpora/bit-select/check-float-blend.mjs "$out/input.bin" "$@"
      node corpora/stream-order/traps.mjs "$@"
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify-selected)
    unset AS_SIMD_FLOAT_BLEND AS_SIMD_DYADIC_FLOAT AS_SIMD_BYTE_FLOAT_BLEND
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/bit-select/$suite.ts" \
        --config none --enable simd --disable relaxed-simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/selected.wasm"
      node corpora/bit-select/verify-float-blend-profile.mjs "$dir" "$engine"
      node corpora/bit-select/check-float-blend.mjs "$out/input.bin" "$dir/selected.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/selected.wasm"
    done
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" half-up ceil
    done
    ;;
  *) exit 2 ;;
esac
