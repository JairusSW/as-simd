#!/bin/sh
set -eu
dir=$1
input=$2
host=$3
out=$4
runner=${5:-}
sweep=${6:-final}
mkdir -p "$out"
for order in forward reverse; do
  set -- plain current hand2 hand4 auto2 auto4 offset4
  if [ "$sweep" = retry ]; then
    set -- plain current auto4 auto4-4096 auto4-adaptive
    if [ "$host" = hub ]; then
      set -- plain current auto2 auto4 auto2-4096 auto4-4096 auto2-adaptive auto4-adaptive
    fi
  fi
  for engine in node bun; do
    if [ "$sweep" = public ]; then
      target=arm64; hint=jsc
      if [ "$host" = hub ]; then target=x64; fi
      if [ "$engine" = node ]; then hint=v8; fi
      set -- public-plain "public-$target-$hint"
    fi
    "$engine" corpora/utf-as/validator/run.mjs "$dir" "$input" "$order" "$@" \
      > "$out/$host-utf-validator-$sweep-$engine-$order.jsonl"
  done
  if [ -n "$runner" ]; then
    if [ "$sweep" = retry ]; then
      set -- plain current offset4 offset4-4096 offset4-adaptive
    fi
    if [ "$sweep" = public ]; then
      set -- public-plain public-x64-wago
    fi
    "$runner" "$dir" "$input" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$@" \
      > "$out/$host-utf-validator-$sweep-wago-$order.jsonl"
  fi
done
