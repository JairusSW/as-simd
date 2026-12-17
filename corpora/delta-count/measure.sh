#!/bin/sh
set -eu
target=${1:?payload file}
out=${2:?results directory}
size=${3:?input length}
wago=${4:?Wago runner}
rev=${5:?Wago revision}
root=${AS_SIMD_DELTA_DIR:-build/delta-count}
mkdir -p "$out"
pairs="plain:ordered control:ordered hand:ordered plain:staged control:staged hand:staged"
suite=delta-count
if [ "${AS_SIMD_DELTA_MIXED:-0}" = 1 ]; then
  pairs="staged:staged8 staged:mixed staged:mixed8 staged8:mixed8 staged:extract"
  suite=delta-count-mixed
fi
if [ "${AS_SIMD_DELTA_PACKED:-0}" = 1 ]; then
  pairs="plain:narrow control:narrow hand:narrow staged:narrow staged8:narrow8 narrow8:narrow-gp8 plain:narrow8 plain:narrow-gp8 hand:narrow8 hand:narrow-gp8"
  suite=delta-count-packed
fi
for order in forward reverse; do
  for engine in v8 jsc; do
    runtime=node
    if [ "$engine" = jsc ]; then runtime=${AS_SIMD_BUN:-bun}; fi
    for pair in $pairs; do
      base=${pair%:*}
      profile=${pair#*:}
      set -- "$root/$engine/$base.wasm" "$root/$engine/$profile.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runtime" corpora/applications/run.mjs "$@" "$target" "$size" 4194304 > "$out/$engine-$base-$profile-$order.jsonl"
    done
  done
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/wago-$order-host.json"
  AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root/wago" "$target" "$order" "$rev" "$suite" > "$out/wago-$order.jsonl"
done
node corpora/delta-count/report.mjs "$target" "$out" "$size" "$rev" > "$out/summary.jsonl"
