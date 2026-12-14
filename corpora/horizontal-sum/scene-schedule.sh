#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=$1
action=$2
suite=raster-comparison
root="build/$suite"
src=corpora/horizontal-sum/scene-schedule.ts
profiles="plain hand auto polyfill swar gp-extract gp-load sparse"
check=check
if [ "${AS_SIMD_IMAGE_MOMENTS:-0}" = 1 ]; then
  suite=image-moments
  root="build/$suite"
  src=corpora/horizontal-sum/image-moments.ts
  profiles="plain auto polyfill swar packed inline"
  check=check-moments
elif [ "${AS_SIMD_RASTER_AUTO_MIXED:-0}" = 1 ]; then
  suite=raster-auto-mixed
  root="build/$suite"
  profiles="plain auto hand gp-load auto-mixed"
elif [ "${AS_SIMD_RASTER_AUTO_MIXED:-0}" = early ]; then
  suite=raster-auto-early
  root="build/$suite"
  profiles="plain auto hand auto-mixed auto-early auto-early-single"
elif [ "${AS_SIMD_RASTER_AUTO_MIXED:-0}" = batch ]; then
  suite=raster-auto-batch
  root="build/$suite"
  profiles="plain auto hand auto-mixed gp-batch auto-batch"
fi
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export AS_SIMD_BUFFER_PHASE=0

case "$action" in
  build)
    map=$3
    mkdir -p "$root/$arch/v8" "$root/$arch/jsc" "$root/$arch/wago"
    for profile in $profiles; do
      hand=0 gp=0 skip=0 optimize=1 simd=--enable engines=v8
      products=0 inline=0 mixed=0 sum_unroll=1
      set --
      case "$profile" in
        hand) hand=1 ;;
        auto|swar|polyfill) engines="v8 jsc wago"; set -- --transform ./transform ;;
        auto-mixed) engines="v8 jsc wago"; mixed=1; set -- --transform ./transform ;;
        auto-batch) engines="v8 jsc wago"; mixed=batch; set -- --transform ./transform ;;
        auto-early|auto-early-single)
          engines="v8 jsc wago"; mixed=early; set -- --transform ./transform
          if [ "$profile" = auto-early-single ]; then sum_unroll=0; fi
          ;;
        gp-extract) gp=1 ;;
        gp-load) gp=2 ;;
        gp-batch) gp=3 ;;
        sparse) skip=1 ;;
        packed|inline)
          engines="v8 jsc wago"; simd=--disable; products=1; set -- --transform ./transform
          if [ "$profile" = inline ]; then inline=1; fi
          ;;
      esac
      case "$profile" in swar|polyfill) simd=--disable ;; esac
      if [ "$profile" = polyfill ]; then optimize=0; fi
      for engine in $engines; do
        AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_OPTIMIZE="$optimize" \
          AS_SIMD_WORD_BYTE_PRODUCTS=$products AS_SIMD_WORD_BYTE_PRODUCTS_INLINE=$inline \
          AS_SIMD_MIXED_BYTE_SUM=$mixed AS_SIMD_SUM_UNROLL=$sum_unroll \
          node_modules/.bin/asc "$src" --config none "$simd" simd -O3 --exportRuntime "$@" \
          --use HAND="$hand" --use SCENE_GP_LIGHT="$gp" --use SCENE_SKIP_EQUAL="$skip" \
          -o "$root/$arch/$engine/$profile.wasm"
        if [ "$simd" = --disable ]; then
          wasm-tools validate --features all,-simd,-relaxed-simd "$root/$arch/$engine/$profile.wasm"
        fi
      done
      if [ "$engines" = v8 ]; then
        for engine in jsc wago; do
          cp "$root/$arch/v8/$profile.wasm" "$root/$arch/$engine/$profile.wasm"
        done
      fi
    done
    node corpora/horizontal-sum/scene-schedule-input.mjs prepare "$root" "$map"
    ;;
  check|measure)
    runner=$3
    pairs=$profiles
    if [ "$suite" = raster-auto-mixed ]; then pairs="$pairs auto-mixed-hand"; fi
    if [ "$action" = check ]; then
      node corpora/horizontal-sum/scene-schedule-input.mjs "$check" "$root" "$root/$arch/v8/"*.wasm
      bun corpora/horizontal-sum/scene-schedule-input.mjs "$check" "$root" "$root/$arch/jsc/"*.wasm
    fi
    for kind in map dense; do
      for size in 65536 1048576; do
        input="$root/$kind-$size.bin"
        if [ "$action" = check ]; then
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" check "$revision" "$suite"
          continue
        fi
        results="$root/results/$arch/$kind-$size"
        mkdir -p "$results"
        for order in forward reverse; do
          for runtime in node bun; do
            case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
            for profile in $pairs; do
              candidate=$profile
              case "$profile" in
                plain) continue ;;
                gp-extract|gp-load|sparse) base=hand ;;
                gp-batch|auto-batch) base=auto-mixed ;;
                auto-mixed) base=auto ;;
                auto-mixed-hand) base=hand; candidate=auto-mixed ;;
                auto-early|auto-early-single) base=auto-mixed ;;
                *) base=plain ;;
              esac
              if [ "$order" = forward ]; then set -- "$base" "$candidate"; else set -- "$candidate" "$base"; fi
              "$runtime" corpora/applications/run.mjs \
                "$root/$arch/$engine/$1.wasm" "$root/$arch/$engine/$2.wasm" "$input" "$size" 4194304 \
                > "$results/$arch-$suite-$profile-$runtime-$order-$size.jsonl"
            done
          done
          node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
            > "$results/$arch-$suite-wago-$order-$size-host.json"
          AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$root/$arch/wago" "$input" "$order" "$revision" "$suite" \
            > "$results/$arch-$suite-wago-$order-$size.jsonl"
        done
        node corpora/stream-cursors/report-tiles.mjs "$input" "$results" > "$results/summary.jsonl"
      done
    done
    ;;
  *) exit 2 ;;
esac
