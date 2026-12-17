#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure, verify-profile, check-pseudo or check-signed-pseudo}
arch=${2:?arm64 or x64}
out=build/quantize-pack/$arch
source=quantize
suite=quantize-pack
oracle=
fixtures="special normalized depth"
option=AS_SIMD_UNSIGNED_FLOAT_PACK
candidates="bits relaxed"
if [ "${AS_SIMD_QUANTIZE_PACK_SIGNED:-0}" = 1 ]; then
  out=build/quantize-signed-pack/$arch
  source=quantize-signed
  suite=quantize-pack-signed
  oracle=--signed
  fixtures="normalized audio"
  option=AS_SIMD_SIGNED_FLOAT_PACK
  candidates="bits relaxed int-clamp"
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
case "$action" in
  build|verify-profile)
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      profiles="plain control hand $candidates core"
      if [ "$action" = verify-profile ]; then
        profiles="$profiles selected core-selected core-control"
        if [ -n "$oracle" ]; then profiles="$profiles core-int-clamp"; fi
      fi
      for profile in $profiles; do
        mode=0
        set -- --config none --enable simd --exportRuntime -O3
        case "$profile" in
        core*)
          set -- "$@" --disable relaxed-simd
          ;;
        *)
          set -- "$@" --enable relaxed-simd
          ;;
        esac
        case "$profile" in
          control|selected|core-control|core-selected) set -- "$@" --transform ./transform ;;
          hand) set -- "$@" --use AS_SIMD_QUANTIZE_HAND=1 ;;
          bits|relaxed|int-clamp) set -- "$@" --transform ./transform; mode=$profile ;;
          core) set -- "$@" --transform ./transform; mode=bits ;;
          core-int-clamp) set -- "$@" --transform ./transform; mode=int-clamp ;;
        esac
        (
          export AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" "$option=$mode"
          case "$profile" in selected|core-selected) unset "$option" ;; esac
          node_modules/.bin/asc "corpora/pixels/$source.ts" "$@" -o "$dir/$profile.wasm" -t "$dir/$profile.wat"
        )
      done
      wasm-tools validate --features all,-relaxed-simd "$dir/core.wasm"
      if rg -q '\bi32x4\.(relaxed_trunc|trunc_sat)_f32x4' "$dir/bits.wat"; then
        echo "A conversion escaped float bit packing in $arch/$engine" >&2
        exit 1
      fi
      rg -q 'i32x4\.relaxed_trunc_f32x4_s' "$dir/relaxed.wat"
      set -- "$dir/plain.wasm" "$dir/control.wasm" "$dir/hand.wasm" "$dir/bits.wasm" "$dir/relaxed.wasm" "$dir/core.wasm"
      if [ -n "$oracle" ]; then
        rg -q 'i32x4\.min_s' "$dir/int-clamp.wat"
        set -- "$@" "$dir/int-clamp.wasm"
      fi
      if [ "$action" = verify-profile ]; then
        wasm-tools validate --features all,-relaxed-simd "$dir/core-selected.wasm"
        node corpora/pixels/verify-quantize-profile.mjs "$dir" "$arch" "$engine"
        set -- "$@" "$dir/selected.wasm" "$dir/core-selected.wasm"
      fi
      node corpora/pixels/check-quantize.mjs "$out" --ties $oracle "$@"
      node corpora/stream-order/traps.mjs "$@"
    done
    if [ "$action" = verify-profile ] || [ "${AS_SIMD_QUANTIZE_MODULES_ONLY:-0}" = 1 ]; then exit; fi
    sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure)
    export JSC_useWasmRelaxedSIMD=1
    for fixture in $fixtures; do
      for phase in 0 1; do
        AS_SIMD_PAIRED_INPUT="$out/$fixture.bin" AS_SIMD_PAIRED_PHASE="$phase" \
          AS_SIMD_PAIRED_RESULTS="$out/$fixture/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain control hand" \
          sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" $candidates
      done
    done
    ;;
  check-pseudo)
    out="build/quantize-pseudo/$arch"
    for engine in v8 jsc wago; do
      dir="$out/$engine"
      mkdir -p "$dir"
      for narrow in 0 1; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_FLOAT_NARROW="$narrow" \
          AS_SIMD_UNSIGNED_FLOAT_PACK=0 node_modules/.bin/asc corpora/pixels/quantize.ts \
          --config none --enable simd --disable relaxed-simd --exportRuntime -O3 \
          --use AS_SIMD_QUANTIZE_PSEUDO=1 --transform ./transform -o "$dir/$narrow.wasm" -t "$dir/$narrow.wat"
      done
      rg -q 'f32x4\.pmin' "$dir/0.wat"
      if rg -q 'f32x4\.(pmin|pmax)' "$dir/1.wat"; then
        echo "A pseudo clamp escaped the integer pack in $arch/$engine" >&2
        exit 1
      fi
      node corpora/pixels/check-quantize.mjs "$out" --ties "$dir/0.wasm" "$dir/1.wasm"
      node corpora/stream-order/traps.mjs "$dir/0.wasm" "$dir/1.wasm"
    done
    ;;
  check-signed-pseudo)
    out="build/quantize-signed-pseudo/$arch"
    mkdir -p "$out"
    for mode in 0 bits int-clamp relaxed; do
      AS_SIMD_SIGNED_FLOAT_PACK="$mode" AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago \
        node_modules/.bin/asc corpora/pixels/quantize-signed.ts --config none --enable simd --enable relaxed-simd \
        --exportRuntime -O3 --use AS_SIMD_QUANTIZE_PSEUDO=1 --transform ./transform -o "$out/$mode.wasm"
    done
    node corpora/pixels/check-quantize.mjs "$out" --ties --signed --pseudo \
      "$out/0.wasm" "$out/bits.wasm" "$out/int-clamp.wasm" "$out/relaxed.wasm"
    ;;
  *) exit 2 ;;
esac
