#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build or measure}
arch=${2:?arm64 or x64}
out=build/quantize-pack/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for profile in plain control hand bits relaxed core; do
        mode=0
        set -- --config none --enable simd --exportRuntime -O3
        if [ "$profile" = core ]; then
          set -- "$@" --disable relaxed-simd
        else
          set -- "$@" --enable relaxed-simd
        fi
        case "$profile" in
          control) set -- "$@" --transform ./transform ;;
          hand) set -- "$@" --use AS_SIMD_QUANTIZE_HAND=1 ;;
          bits|relaxed) set -- "$@" --transform ./transform; mode=$profile ;;
          core) set -- "$@" --transform ./transform; mode=bits ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_UNSIGNED_FLOAT_PACK="$mode" \
          node_modules/.bin/asc corpora/pixels/quantize.ts "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
      done
      wasm-tools validate --features all,-relaxed-simd "$dir/core.wasm"
      if rg -q '\bi32x4\.(relaxed_trunc|trunc_sat)_f32x4' "$dir/bits.wat"; then
        echo "A conversion escaped float bit packing in $arch/$engine" >&2
        exit 1
      fi
      rg -q 'i32x4\.relaxed_trunc_f32x4_s' "$dir/relaxed.wat"
      set -- "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/bits.wasm" "$dir/relaxed.wasm" "$dir/core.wasm"
      node corpora/pixels/check-quantize.mjs "$out" --ties "$@"
      node corpora/stream-order/traps.mjs "$@"
    done
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export JSC_useWasmRelaxedSIMD=1
    for fixture in special normalized depth; do
      for phase in 0 1; do
        AS_SIMD_PAIRED_INPUT="$out/$fixture.bin" AS_SIMD_PAIRED_PHASE="$phase" \
          AS_SIMD_PAIRED_RESULTS="$out/$fixture/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control hand" \
          sh corpora/measure-paired-streams.sh "$out" quantize-pack "$revision" bits relaxed
      done
    done
    ;;
  *) exit 2 ;;
esac
