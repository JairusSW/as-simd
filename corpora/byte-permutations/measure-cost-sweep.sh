#!/bin/sh
set -eu
arch=${1:?arm64 or x64}
payload=${2:?pinned input payload}
wago=${3:?Wago stream runner}
suite=${4:-word-cost-sweep}
case "$suite" in word-cost-sweep|word-asymmetric-sweep) ;; *) exit 2 ;; esac
root="build/$suite/$arch"
mkdir -p "$root/results" "$root/wago-results"
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=4194304
for order in forward reverse; do
  for runtime in node bun; do
    case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
    for base in control plain; do
      if [ "$order" = forward ]; then set -- "$base" trial; else set -- trial "$base"; fi
      "$runtime" corpora/applications/run.mjs \
        "$root/$engine/$1.wasm" "$root/$engine/$2.wasm" "$payload" 1048576 4194304 \
        > "$root/results/$base-$engine-$order.jsonl"
    done
  done
  AS_SIMD_STREAM_SWEEP_BYTES=1048576 "$wago" "$root/wago" "$payload" "$order" \
    227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" \
    > "$root/wago-results/$order.jsonl"
done
