#!/bin/sh
set -eu
arch=${1:?arm64 or x64}
case "$arch" in arm64|x64) ;; *) exit 2 ;; esac
root=${2:-build/pointwise-binary}
input=${3:?input payload}
wago=${4:?Wago stream runner}
node=${AS_SIMD_NODE:-node}
bun=${AS_SIMD_BUN:-bun}
candidate=auto
results="$root/results-x64-tuned"
if [ "$arch" = arm64 ]; then
  candidate=word
  results="$root/results-arm-tuned"
fi
mkdir -p "$results" "$root/targets/$arch-wago-bench"
cp "$root/plain.wasm" "$root/targets/$arch-wago-bench/plain.wasm"
cp "$root/targets/$arch-wago-control.wasm" "$root/targets/$arch-wago-bench/control.wasm"
cp "$root/targets/$arch-wago-$candidate.wasm" "$root/targets/$arch-wago-bench/word.wasm"
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
for order in forward reverse; do
  for engine in v8 jsc; do
    case "$engine" in v8) runtime=$node ;; jsc) runtime=$bun ;; esac
    if [ "$order" = forward ]; then set -- control "$candidate"; else set -- "$candidate" control; fi
    "$runtime" corpora/applications/run.mjs "$root/targets/$arch-$engine-$1.wasm" \
      "$root/targets/$arch-$engine-$2.wasm" "$input" 1048576 4194304 \
      > "$results/$engine-$order.jsonl"
  done
  AS_SIMD_STREAM_SWEEP_BYTES=1048576 "$wago" "$root/targets/$arch-wago-bench" \
    "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 pointwise-binary \
    > "$results/wago-$order.jsonl"
done
