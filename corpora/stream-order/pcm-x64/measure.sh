#!/bin/sh
set -eu

mode=${1:-screen}
case "$mode" in
  screen|confirm|skew|wago) ;;
  *) printf 'usage: %s screen|confirm|skew|wago\n' "$0" >&2; exit 2 ;;
esac

for length in 65536 1048576; do
  for phase in 0 1; do
    export AS_SIMD_BUFFER_PHASE="$phase"
    if [ "$mode" = wago ]; then
      for order in forward reverse; do
        AS_SIMD_STREAM_SWEEP_BYTES="$length" AS_SIMD_COHORT_ROUND_BYTES=8388608 \
          ./wago-build/wago . input.bin "$order" "$(cat wago-revision)" pcm-x64 \
          > "wago-$phase-$length-$order.jsonl"
      done
      continue
    fi

    for engine in v8 jsc; do
      case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
      if [ "$mode" = skew ]; then
        for skew in 1 2 15 64 128; do
          AS_SIMD_OUTPUT_SKEW="$skew" "$runtime" applications/run.mjs "$engine-default.wasm" \
            "$engine-candidate.wasm" input.bin "$length" 8388608 > "$engine-$phase-$length-skew-$skew.jsonl"
        done
      elif [ "$mode" = screen ]; then
        for variant in "$engine-default" "$engine-stores" "$engine-both-inputs" hand generic serial \
            ordered4 ordered8 pairs4 pairs8 loads4 loads8 tiles4 tiles8 end4 pipeline4; do
          "$runtime" applications/run.mjs plain.wasm "$variant.wasm" input.bin "$length" 8388608 \
            > "$engine-$phase-$length-$variant.jsonl"
        done
        if [ "$phase" = 1 ]; then
          for skew in 1 2 15; do
            AS_SIMD_OUTPUT_SKEW="$skew" "$runtime" applications/run.mjs plain.wasm \
              "$engine-default.wasm" input.bin "$length" 8388608 > "$engine-$phase-$length-skew-$skew.jsonl"
          done
        fi
      else
        for base in plain hand "$engine-default" polyfill; do
          variant="$engine-candidate"
          if [ "$base" = polyfill ]; then variant="swar-$engine"; fi
          for order in forward reverse; do
            set -- "$base.wasm" "$variant.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" applications/run.mjs "$@" input.bin "$length" 8388608 \
              > "$engine-$phase-$length-$base-$variant-$order.jsonl"
          done
        done
      fi
    done
  done
done
