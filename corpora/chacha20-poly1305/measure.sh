#!/bin/sh
set -eu
arch=$1
out=$2
wago=$3
revision=$4
suite=${5:-manual}
root="build/chacha20-poly1305/$arch"
if [ "$suite" != manual ]; then root="build/chacha20-poly1305/$suite-$arch"; fi
mkdir -p "$out"
node corpora/chacha20-poly1305/run.mjs "$root" oracle "" "$suite" > "$out/oracle.jsonl"
for order in forward reverse; do
  node corpora/chacha20-poly1305/run.mjs "$root/v8" "$order" "$out/oracle.jsonl" "$suite" > "$out/v8-$order.jsonl"
  bun corpora/chacha20-poly1305/run.mjs "$root/jsc" "$order" "$out/oracle.jsonl" "$suite" > "$out/jsc-$order.jsonl"
  "$wago" "$root/wago" "$out/oracle.jsonl" "$order" "$revision" "$suite" > "$out/wago-$order.jsonl"
done
