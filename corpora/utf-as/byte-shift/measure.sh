#!/bin/sh
set -eu
arch=${1:?pass arm64 or x64}
input=${2:?pass the JSON payload directory}
runner=${3:-}
suite=${4:-all}
out=build/utf-nibbles
mkdir -p "$out/results"
for order in forward reverse; do
  engines="node bun"
  if [ -n "$runner" ]; then engines="$engines wago"; fi
  for engine in $engines; do
    case "$engine" in node) hint=v8;; bun) hint=jsc;; wago) hint=wago;; esac
    stem="$arch-$hint"
    case "$suite" in
      all) set -- "$arch-plain" "$stem-control" "$stem-automatic" "$stem-byte-signed" "$stem-merged" "$stem-merged-dense" "$stem-eager";;
      transitions) set -- "$arch-plain" "$stem-control" "$stem-automatic" "$stem-transitions" "$stem-merged" "$stem-merged-dense";;
      shifts) set -- "$stem-control" "$stem-byte" "$stem-byte-signed";;
      *) exit 2;;
    esac
    file="$out/results/$arch-$suite-$engine-$order.jsonl"
    if [ "$engine" = wago ]; then
      "$runner" "$out" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@" > "$file"
    else
      "$engine" corpora/utf-as/validator/run.mjs "$out" "$input" "$order" "$@" > "$file"
    fi
  done
done
