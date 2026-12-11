#!/bin/sh
set -eu
arch=${1:?pass x64 or arm64}
suite=${2:?pass utf or json}
runner=${3:-}
dir="build/text-masks/$arch"
json=build/corpora/json-window
payloads="$json/upstream/assembly/__benches__/payloads"
out="$dir/results"
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for order in forward reverse; do
  if [ "$suite" = utf ]; then
    for engine in node bun; do
      hint=v8
      if [ "$engine" = bun ]; then hint=jsc; fi
      "$engine" corpora/utf-as/validator/run.mjs "$dir" "$payloads" "$order" \
        "utf-$hint-control" "utf-$hint-boolean" > "$out/utf-$engine-$order.jsonl"
    done
    if [ -n "$runner" ]; then
      "$runner" "$dir" "$payloads" "$order" "$revision" utf-wago-control utf-wago-boolean \
        > "$out/utf-wago-$order.jsonl"
    fi
  elif [ "$suite" = json ]; then
    for name in canada citm_catalog twitter; do
      for mode in predicate lazy; do
        for engine in node bun; do
          set -- "$dir/$name-control.wasm" "$dir/$name-$mode.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$engine" corpora/json-as/models.mjs "$@" "$payloads/$name.min.json" \
            --schema="$json/models/$name.schema.json" > "$out/json-$name-$mode-$engine-$order.jsonl"
        done
      done
      if [ -n "$runner" ]; then
        "$runner" "$dir" "$payloads" "$order" "$revision" "$name" control predicate lazy \
          > "$out/json-$name-wago-$order.jsonl"
      fi
    done
  else
    exit 2
  fi
done
