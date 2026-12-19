#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
out="build/relative-shifts/$arch/results"
mkdir -p "$out"
for runtime in node bun; do
  if ! command -v "$runtime" >/dev/null 2>&1; then continue; fi
  engine=v8
  if [ "$runtime" = bun ]; then engine=jsc; fi
  dir="build/relative-shifts/$arch/$engine"
  for baseline in stock control; do
    "$runtime" corpora/alu-mix/measure-relative-shifts.mjs \
      "$dir/$baseline.wasm" "$dir/candidate.wasm" > "$out/$runtime-$baseline-candidate.jsonl"
    "$runtime" corpora/alu-mix/measure-relative-shifts.mjs \
      "$dir/candidate.wasm" "$dir/$baseline.wasm" > "$out/$runtime-candidate-$baseline.jsonl"
  done
done
