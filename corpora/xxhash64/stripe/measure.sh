#!/bin/sh
set -eu
arch=$1
payload=$2
results=$3
runner=${4:-}
suite=${AS_SIMD_XXH_STRIPE_SUITE:-stripe}
modules=build/xxh-stripe
jsLengths="256 65536"
wagoLengths="256 65536 1048576"
variants="plain hand preload unroll2 unroll4 premultiply gp-vector-load"
roundBytes=16777216
if [ "$suite" = pipeline ]; then
  modules=build/xxh-stripe-pipeline
  jsLengths="256 1024 65536 1048576"
  wagoLengths=$jsLengths
  variants="plain hand auto2 auto4 early2 early4 mixed2 mixed4"
elif [ "$suite" = signal-tags ]; then
  modules=build/xxh-signal-tags
  jsLengths="240 1008 65520 1048560"
  wagoLengths=$jsLengths
  variants="plain hand auto hand-auto plain-auto"
elif [ "$suite" = fallback-rotate ]; then
  modules=build/xxh-stripe-fallback-rotate
  jsLengths="1024 65536 1048576"
  wagoLengths=$jsLengths
  variants="auto hand-auto plain-auto"
  roundBytes=4194304
  export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
elif [ "$suite" = fallback ]; then
  modules=build/xxh-stripe-fallback
  jsLengths="256 1024 65536 1048576"
  wagoLengths=$jsLengths
  variants="plain polyfill hand auto private hand-auto plain-auto auto-private"
  roundBytes=4194304
fi
mkdir -p "$results"
for order in forward reverse; do
  for engine in node bun; do
    target=v8
    if [ "$engine" = bun ]; then target=jsc; fi
    dir="$modules/$arch-$target"
    for length in $jsLengths; do
      for variant in $variants; do
        set -- "$dir/bench-control.wasm" "$dir/bench-$variant.wasm"
        case "$variant" in
          hand-auto) set -- "$dir/bench-hand.wasm" "$dir/bench-auto.wasm" ;;
          plain-auto) set -- "$dir/bench-plain.wasm" "$dir/bench-auto.wasm" ;;
          auto-private) set -- "$dir/bench-auto.wasm" "$dir/bench-private.wasm" ;;
        esac
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" "$roundBytes" \
          > "$results/$engine-$variant-$length-$order.jsonl"
      done
    done
  done
  if [ -n "$runner" ]; then
    for length in $wagoLengths; do
      AS_SIMD_STREAM_SWEEP_BYTES="$length" "$runner" "$modules/$arch-wago" "$payload" "$order" \
        "${WAGO_STREAM_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}" \
        "xxh-$suite" > "$results/wago-$length-$order.jsonl"
    done
  fi
done
