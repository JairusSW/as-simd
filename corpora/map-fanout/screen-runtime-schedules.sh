#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=$1
root=${AS_SIMD_RUNTIME_SCHEDULE_ROOT:-build/map-runtime-schedule-screen}
prior=${AS_SIMD_RUNTIME_SCHEDULE_PRIOR:-build/map-runtime-fingerprint/arm64}
schedules="word-extract word-gather words-pipeline2 words-pipeline-index words-pipeline-vector words-pipeline-vector2 words-pipeline-shared words-pipeline-shared-first"

case "$action" in
  build)
    for engine in jsc wago; do
      out="$root/$engine"
      mkdir -p "$out"
      for reference in plain hand auto; do
        cp "$prior/$engine/$reference.wasm" "$out/$reference.wasm"
      done
      for schedule in $schedules; do
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_MAP_ROTATES=1 AS_SIMD_MAP_RUNTIME_INPUTS=1 \
          AS_SIMD_MAP_OUTPUTS="$schedule" node_modules/.bin/asc corpora/map-fanout/runtime-fingerprint.ts \
          --config none --enable simd -O3 --exportRuntime --use HAND=0 --use SHIFTED=3 \
          --transform ./transform -o "$out/$schedule.wasm"
      done
      node corpora/map-fanout/check.mjs "$out/plain.wasm" "$out/auto.wasm" "$out"/word*.wasm
    done
    ;;
  measure)
    input=$2
    wago=$3
    revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
    results="$root/results"
    export AS_SIMD_BUFFER_PHASE=0
    mkdir -p "$results"
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$results/host.json"
    for candidate in hand $schedules; do
      jsc="$root/jsc"
      group="$root/groups/$candidate"
      mkdir -p "$group"
      cp "$root/wago/plain.wasm" "$group/plain.wasm"
      cp "$root/wago/hand.wasm" "$group/hand.wasm"
      cp "$root/wago/auto.wasm" "$group/control.wasm"
      cp "$root/wago/$candidate.wasm" "$group/auto.wasm"
      for size in 65536 1048576; do
        if ! cmp -s "$jsc/auto.wasm" "$jsc/$candidate.wasm"; then
          bun corpora/applications/run.mjs "$jsc/auto.wasm" "$jsc/$candidate.wasm" "$input" "$size" 8388608 2 > "$results/$candidate-jsc-forward-$size.jsonl"
          bun corpora/applications/run.mjs "$jsc/$candidate.wasm" "$jsc/auto.wasm" "$input" "$size" 8388608 2 > "$results/$candidate-jsc-reverse-$size.jsonl"
        fi
        if [ "$candidate" != hand ] && ! cmp -s "$group/control.wasm" "$group/auto.wasm"; then
          for order in forward reverse; do
            AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$group" "$input" "$order" "$revision" map-fingerprint-rotations \
              > "$results/$candidate-wago-$order-$size.jsonl"
          done
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
