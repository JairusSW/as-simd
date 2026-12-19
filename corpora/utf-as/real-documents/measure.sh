#!/bin/sh
set -eu
root=$(CDPATH= cd -- "$(dirname -- "$0")/../../.." && pwd)
modules=${1:-"$root/build/utf-real"}
out=${2:-"$modules/results"}
mkdir -p "$out"
for runtime in node bun; do
  if ! command -v "$runtime" >/dev/null 2>&1; then continue; fi
  engine=v8
  if [ "$runtime" = bun ]; then engine=jsc; fi
  for fixture in json html; do
    if [ "$fixture" = json ]; then
      export UTF_BENCH_PAYLOADS="$root/../json-as/assembly/__benches__/payloads"
      unset UTF_BENCH_WIKIPEDIA
    else
      unset UTF_BENCH_PAYLOADS
      export UTF_BENCH_WIKIPEDIA="$root/../utf-as/assembly/__benches__/fixtures/simdutf"
    fi
    "$runtime" "$root/corpora/utf-as/run.mjs" \
      "$modules/stock.wasm" "$modules/default-$engine.wasm" \
      > "$out/$runtime-$fixture-stock-default.jsonl"
    "$runtime" "$root/corpora/utf-as/run.mjs" \
      "$modules/default-$engine.wasm" "$modules/stock.wasm" \
      > "$out/$runtime-$fixture-default-stock.jsonl"
  done
done
