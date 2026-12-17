#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

arch=${1:?target architecture}
action=${2:?build, qualify, runner or measure}
out=build/qword-constants/$arch
suite=qword-constants
baselines="plain control hand"
candidates="sparse narrow auto"
if [ "${AS_SIMD_QWORD_ORDER_SWEEP:-0}" = 1 ]; then
  suite=qword-constants-order
  out=build/$suite/$arch
  baselines="plain hand late"
  candidates="early early-all"
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    mkdir -p "$out"
    cp "${3:?input fixture}" "$out/input.bin"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in $baselines $candidates; do
        hand=0 schedule=0 order=late
        set -- --transform ./transform
        case "$profile" in
          plain) set -- ;;
          hand) hand=1; set -- ;;
          sparse|narrow|auto) schedule=$profile ;;
          late|early|early-all)
            order=$profile
            case "$arch/$engine" in
              arm64/jsc|x64/v8) schedule=auto ;;
              x64/jsc) schedule=narrow ;;
              *) schedule=sparse ;;
            esac
            ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_QWORD_CONSTANTS="$schedule" \
          AS_SIMD_QWORD_CONSTANTS_ORDER="$order" \
          node_modules/.bin/asc corpora/qword-constants/index.ts --config none --enable simd --disable relaxed-simd \
            -O3 --exportRuntime --use "HAND=$hand" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      set --
      for profile in $baselines $candidates; do set -- "$@" "$dir/$profile.wasm"; done
      node corpora/check.mjs "$@"
      node corpora/stream-order/traps.mjs --large-groups "$@"
    done
    ;;
  runner) sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision" ;;
  qualify)
    unset AS_SIMD_QWORD_CONSTANTS AS_SIMD_QWORD_CONSTANTS_ORDER
    order=late
    if [ "$suite" = qword-constants-order ]; then order=; fi
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      expected=sparse
      case "$arch/$engine" in
        arm64/jsc|x64/v8) expected=auto ;;
        x64/jsc) expected=narrow ;;
      esac
      if [ "$suite" = qword-constants-order ]; then
        case "$engine" in
          v8) expected=early ;;
          jsc) expected=early-all ;;
          wago) expected=late ;;
        esac
      fi
      (
        if [ -n "$order" ]; then export AS_SIMD_QWORD_CONSTANTS_ORDER="$order"; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc corpora/qword-constants/index.ts --config none --enable simd --disable relaxed-simd \
            -O3 --exportRuntime --use HAND=0 --transform ./transform -o "$dir/default.wasm"
      )
      cmp "$dir/$expected.wasm" "$dir/default.wasm"
    done
    ;;
  measure)
    AS_SIMD_PAIRED_BASELINES="$baselines" sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" $candidates
    ;;
  *) exit 2 ;;
esac
