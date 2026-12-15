#!/bin/sh
set -eu
export AS_SIMD_BUFFER_PHASE=0
input=${AS_SIMD_COMPACT_INPUT:-pair-lookup-input.bin}
output=${AS_SIMD_COMPACT_RESULTS:-results}
mkdir -p "$output"
comparisons='plain:native native:grouped native:integer plain:integer plain:prior prior:fp4 prior:packed prior:signed prior:signed-padded plain:signed plain:signed-padded'
if [ "${1:-}" = confirm ]; then
  comparisons="plain:integer native:integer hand:integer prior:signed-padded plain:signed-padded"
fi
for size in 65536 1048576; do
  for order in forward reverse; do
    for engine in v8 jsc; do
      case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
      for pair in $comparisons; do
        baseline=${pair%:*} candidate=${pair#*:}
        set -- "$baseline" "$candidate"
        if [ "$order" = reverse ]; then set -- "$candidate" "$baseline"; fi
        "$runtime" applications/run.mjs "$engine/$1.wasm" "$engine/$2.wasm" "$input" "$size" 4194304 \
          > "$output/$engine-$size-$baseline-$candidate-$order.jsonl"
      done
    done
    AS_SIMD_STREAM_SWEEP_BYTES="$size" ./wago-build/wago wago "$input" "$order" \
      "$(cat wago-revision)" float-formats-pair-lookup-x64 > "$output/wago-$size-$order.jsonl"
  done
done
