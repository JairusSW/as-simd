#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build or measure}
root=${AS_SIMD_FIXED_RUN_DIR:-build/fixed-runs/$arch}
if [ "$action" = build ]; then
  for engine in v8 jsc wago; do
    dir="$root/$engine"
    mkdir -p "$dir"
    for profile in plain control auto; do
      set -- --transform ./transform
      enabled=0
      if [ "$profile" = plain ]; then set --; fi
      if [ "$profile" = auto ]; then enabled=1; fi
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_RESUME_FIXED_POINT="$enabled" \
        node_modules/.bin/asc corpora/bitmap/fixed-run.ts --config none --enable simd -O3 --exportRuntime "$@" \
        -o "$dir/$profile.wasm" --textFile "$dir/$profile.wat"
    done
    awk '/loop .*as-simd-fixed-runs-scan$/ { found++ } END { exit found != 6 }' "$dir/auto.wat"
    node corpora/bitmap/check-fixed-run.mjs "$dir"
  done
  exit
fi
test "$action" = measure
unset AS_SIMD_INPUT_ALIAS AS_SIMD_INPUT_SPANS AS_SIMD_OUTPUT_SKEW AS_SIMD_FORWARD_OVERLAP
export AS_SIMD_OUTPUT_ALIAS=first-input AS_SIMD_PAIRED_BASELINES="plain control"
export AS_SIMD_BENCH_WARMUP=${AS_SIMD_BENCH_WARMUP:-32}
mkdir -p "$root/input"
for bytes in 65536 1048576; do
  for kernel in pcmMagnitude lumaBrightness thresholdImage depthClamp pixelMask floatEnvelope; do
    for layout in late dense; do
      input="$root/input/$bytes-$kernel-$layout.bin"
      node corpora/bitmap/fixed-run-input.mjs "$input" "$bytes" "$kernel" "$layout"
      for phase in 0 1; do
        AS_SIMD_PAIRED_SIZES="$bytes" AS_SIMD_PAIRED_JS_ROUND_BYTES="$bytes" \
          AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_INPUT="$input" \
          AS_SIMD_PAIRED_RESULTS="$root/results/$bytes/$kernel/$layout/$phase" \
          sh corpora/measure-paired-streams.sh "$root" fixed-runs \
            227dfd64ddb3760ae8547eb69a27da38c6cd8676 auto
      done
    done
  done
done
