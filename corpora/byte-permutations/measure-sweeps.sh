#!/bin/sh
set -eu
arch=${1:?arm64 or x64}
engine=${2:?v8 or jsc}
runtime=${3:?node or bun executable}
payload=${4:?input payload}
results=${5:?results directory}
baseline=${6:-control}
case "$baseline" in control|previous) ;; *) exit 2 ;; esac
mkdir -p "$results"
for mode in pixel word-swaps; do
  root="build/$mode-permutations/$arch/$engine"
  for order in forward reverse; do
    first=$baseline
    second=auto
    if [ "$order" = reverse ]; then
      first=auto
      second=$baseline
    fi
    AS_SIMD_BUFFER_PHASE=0 "$runtime" corpora/applications/run.mjs \
      "$root/$first.wasm" "$root/$second.wasm" "$payload" 1048576 4194304 \
      > "$results/$mode-$engine-$order.jsonl"
  done
done
