#!/bin/sh
set -eu
modules=${1:?directory containing the engine subdirectories}
inputs=${2:?fixture directory}
out=${3:?receipt directory}
wago=${4:?manifest-driven Wago runner}
revision=${5:?Wago revision}
mkdir -p "$out"
for order in forward reverse; do
  for fixture in canada citm_catalog twitter escapes brackets; do
    for engine in v8 jsc; do
      case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
      for baseline in plain lane-control; do
        set -- "$modules/$engine/$baseline.wasm" "$modules/$engine/lane-folded.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$runtime" corpora/json-as/structural/run.mjs "$inputs/$fixture.utf16le" "$@" \
          > "$out/$engine-$fixture-$baseline-$order.jsonl"
      done
    done
  done
  "$wago" "$modules/wago" "$inputs" "$order" "$revision" plain lane-control lane-folded \
    > "$out/wago-$order.jsonl"
done
