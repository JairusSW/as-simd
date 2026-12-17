#!/bin/sh
set -eu
out=$1
suite=$2
revision=$3
shift 3
export AS_SIMD_BUFFER_PHASE="${AS_SIMD_PAIRED_PHASE:-0}"
results=${AS_SIMD_PAIRED_RESULTS:-"$out/results"}
input=${AS_SIMD_PAIRED_INPUT:-"$out/input.bin"}
mkdir -p "$results"
"$out/runner/wago" "$out/wago" "$input" check "$revision" "$suite"
for length in ${AS_SIMD_PAIRED_SIZES:-65536 1048576}; do
  for order in forward reverse; do
    for engine in ${AS_SIMD_PAIRED_JS_ENGINES-v8 jsc}; do
      runtime=node
      if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
      for candidate; do
        for baseline in ${AS_SIMD_PAIRED_BASELINES:-plain control hand}; do
          first=$baseline
          second=$candidate
          if [ "$order" = reverse ]; then first=$candidate; second=$baseline; fi
          "$runtime" corpora/applications/run.mjs "$out/$engine/$first.wasm" "$out/$engine/$second.wasm" \
            "$input" "$length" "${AS_SIMD_PAIRED_JS_ROUND_BYTES:-4194304}" "${AS_SIMD_PAIRED_OUTPUT_SPANS:-1}" \
            > "$results/$engine-$length-$baseline-$candidate-$order.jsonl"
        done
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$length" "$out/runner/wago" "$out/wago" "$input" "$order" "$revision" \
      "$suite" > "$results/wago-$length-$order.jsonl"
  done
done
