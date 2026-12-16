#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?verify, build, verify-selected or measure}
arch=${2:?arm64 or x64}
suite=integer-float
dyadic=0
if [ "${AS_SIMD_DYADIC_CORPUS:-0}" = 1 ]; then suite="dyadic-float"; dyadic=1; fi
if [ "${AS_SIMD_Q15_CORPUS:-0}" = 1 ]; then suite="fractional-q15"; dyadic=1; fi
boost=0
if [ "${AS_SIMD_Q15_CORPUS:-0}" = boost ]; then suite="boost-q15"; dyadic=1; boost=1; fi
out="build/$suite/$arch"
checker="$suite"
if [ "$suite" = boost-q15 ]; then checker="fractional-q15"; fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676

case "$action" in
  verify|build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand auto; do
        enabled=1
        packed=0
        hand=0
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          control) case "$suite" in *-q15) ;; *) enabled=0 ;; esac ;;
          hand) hand=1; set -- ;;
          auto) case "$suite" in *-q15) packed=1 ;; esac ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_EXACT_FLOAT_INTEGER="$enabled" \
          AS_SIMD_DYADIC_FLOAT="$dyadic" AS_SIMD_FRACTIONAL_Q15="$packed" AS_SIMD_Q15_BOOST="$boost" \
          node_modules/.bin/asc "corpora/bit-select/$suite.ts" \
          --config none --enable simd --disable relaxed-simd -O3 --exportRuntime --use "HAND=$hand" \
          "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      if [ "$suite" = fractional-q15 ] || [ "$suite" = boost-q15 ]; then
        rg -q 'i16x8\.q15mulr_sat_s' "$dir/auto.wat"
        if rg -q 'i16x8\.q15mulr_sat_s|f32x4\.|i32x4\.trunc_sat_f32x4_' "$dir/control.wat"; then
          echo "The fractional control did not lower to widened integer lanes in $arch/$engine" >&2
          exit 1
        fi
      else
        rg -q 'f32x4\.convert_i32x4' "$dir/control.wat"
      fi
      if rg -q 'f32x4\.|i32x4\.trunc_sat_f32x4_' "$dir/auto.wat"; then
        echo "A float operation escaped integer lowering in $arch/$engine" >&2
        exit 1
      fi
      node "corpora/bit-select/check-$checker.mjs" "$out/input.bin" "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/auto.wasm"
    done
    if [ "$action" = build ]; then
      sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    fi
    ;;
  verify-selected)
    case "$suite" in
      *-q15) ;;
      dyadic-float) test "$arch" = x64 ;;
      *) exit 2 ;;
    esac
    unset AS_SIMD_DYADIC_FLOAT AS_SIMD_EXACT_FLOAT_INTEGER AS_SIMD_FRACTIONAL_Q15 AS_SIMD_Q15_BOOST
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" node_modules/.bin/asc "corpora/bit-select/$suite.ts" \
        --config none --enable simd --disable relaxed-simd -O3 --exportRuntime --use HAND=0 \
        --transform ./transform -o "$dir/selected.wasm"
      case "$suite" in
        *-q15) cmp "$dir/auto.wasm" "$dir/selected.wasm" ;;
        *) node corpora/bit-select/verify-dyadic-profile.mjs "$dir" "$engine" ;;
      esac
      node "corpora/bit-select/check-$checker.mjs" "$out/input.bin" "$dir/selected.wasm"
      node corpora/stream-order/traps.mjs "$dir/plain.wasm" "$dir/selected.wasm"
    done
    ;;
  measure)
    for phase in 0 1; do
      AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" \
        sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" auto
    done
    ;;
  *) exit 2 ;;
esac
