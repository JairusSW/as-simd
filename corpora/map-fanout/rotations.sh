#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=map-fingerprint-rotations
modules=${AS_SIMD_ROTATED_FINGERPRINT_ROOT:-build/$suite}
root="$modules/$arch"
fixture=corpora/map-fanout/fingerprint.ts
runtime=${AS_SIMD_MAP_RUNTIME_FIXTURE:-0}
stagger=${AS_SIMD_MAP_RUNTIME_STAGGER:-0}
if [ "$runtime" = 1 ]; then fixture=corpora/map-fanout/runtime-fingerprint.ts; fi
case "$action" in
  build)
    for engine in v8 jsc wago; do
      out="$root/$engine"
      mkdir -p "$out"
      for profile in plain control hand auto; do
        hand=0
        rotate=0
        inputs=0
        width=0
        set --
        case "$profile" in
          control) set -- --transform ./transform ;;
          hand) hand=2 ;;
          auto) set -- --transform ./transform; rotate=1 ;;
        esac
        if [ "$profile" = auto ]; then inputs=$runtime; fi
        if [ "$stagger" != 0 ]; then
          case "$profile" in
            control) rotate=1; inputs=1 ;;
            auto) width=$stagger ;;
          esac
        fi
        case "$stagger:$profile" in stores*:control) width=prior-stores ;; esac
        if [ "$stagger" = 0 ] || [ "$width" = default ]; then
          unset AS_SIMD_MAP_RUNTIME_STAGGER
        else
          export AS_SIMD_MAP_RUNTIME_STAGGER="$width"
        fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_ROTATES="$rotate" \
          AS_SIMD_MAP_RUNTIME_INPUTS="$inputs" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 --exportRuntime --use "HAND=$hand" --use SHIFTED=3 \
            "$@" -o "$out/$profile.wasm" -t "$out/$profile.wat"
      done
      rg -Fq 'i64.rotl' "$out/auto.wat"
      if [ "$runtime" = 1 ]; then
        test "$(rg -c 'loop .*as-simd-outputs-group' "$out/auto.wat")" -eq 2
      fi
      if [ "$stagger" = 0 ] && rg -Fq 'i64.rotl' "$out/control.wat"; then exit 1; fi
      (
        unset AS_SIMD_MAP_ROTATES
        unset AS_SIMD_MAP_RUNTIME_INPUTS
        unset AS_SIMD_MAP_RUNTIME_STAGGER
        case "$stagger" in
          2|4) export AS_SIMD_MAP_RUNTIME_STAGGER=0 ;;
          stores*) export AS_SIMD_MAP_RUNTIME_STAGGER=prior-stores ;;
        esac
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" \
          node_modules/.bin/asc "$fixture" --config none --enable simd -O3 --exportRuntime --use HAND=0 --use SHIFTED=3 \
            --transform ./transform -o "$out/default.wasm"
      )
      selected=control
      if [ "$runtime" = 0 ] && [ "$arch-$engine" = arm64-wago ]; then selected=auto; fi
      if [ "$runtime" = 1 ] && [ "$arch" = arm64 ]; then selected=auto; fi
      case "$stagger" in 2|4|stores*) selected=control ;; esac
      cmp "$out/$selected.wasm" "$out/default.wasm"
      node corpora/map-fanout/check.mjs "$out"/plain.wasm "$out"/control.wasm "$out"/hand.wasm "$out"/auto.wasm
    done
    if [ "$runtime" = 1 ] && [ "$stagger" = 0 ]; then
      for profile in polyfill swar; do
        optimize=1
        if [ "$profile" = polyfill ]; then optimize=0; fi
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=wago AS_SIMD_OPTIMIZE="$optimize" \
          node_modules/.bin/asc "$fixture" --config none --disable simd -O3 --exportRuntime --use HAND=0 \
            --transform ./transform -o "$root/$profile.wasm"
        wasm-tools validate --features all,-simd,-relaxed-simd "$root/$profile.wasm"
      done
      node corpora/map-fanout/check.mjs --owned-memory "$root/wago/plain.wasm" "$root/polyfill.wasm" \
        "$root/swar.wasm" "$root/wago/auto.wasm"
    fi
    ;;
  measure)
    input=$3
    wago=$4
    results="$modules/results/$arch"
    profiles="plain hand auto"
    if [ "$stagger" != 0 ]; then profiles="auto auto-plain auto-hand"; fi
    mkdir -p "$results"
    node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
    for size in ${AS_SIMD_ROTATED_FINGERPRINT_BYTES:-65536 1048576}; do
      for order in forward reverse; do
        for runtime in node bun; do
          engine=v8
          if [ "$runtime" = bun ]; then engine=jsc; fi
          for profile in $profiles; do
            case "$profile" in
              auto-plain) base=plain; candidate=auto ;;
              auto-hand) base=hand; candidate=auto ;;
              *) base=control; candidate=$profile ;;
            esac
            set -- "$root/$engine/$base.wasm" "$root/$engine/$candidate.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/applications/run.mjs "$@" "$input" "$size" 8388608 2 \
              > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
          done
        done
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$input" "$order" \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
          > "$results/$arch-$suite-wago-$order-$size.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
