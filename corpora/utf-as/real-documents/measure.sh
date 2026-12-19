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
    for pair in stock-default stock-portable portable-default; do
      case "$pair" in
        stock-default) first=stock.wasm; second=default-$engine.wasm ;;
        stock-portable) first=stock.wasm; second=portable.wasm ;;
        portable-default) first=portable.wasm; second=default-$engine.wasm ;;
      esac
      "$runtime" "$root/corpora/utf-as/run.mjs" \
        "$modules/$first" "$modules/$second" \
        > "$out/$runtime-$fixture-$pair-forward.jsonl"
      "$runtime" "$root/corpora/utf-as/run.mjs" \
        "$modules/$second" "$modules/$first" \
        > "$out/$runtime-$fixture-$pair-reverse.jsonl"
    done
  done
done
