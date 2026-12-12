#!/bin/sh
set -eu
arch=$1
out=$2
wago=$3
revision=$4
root="build/chacha20-poly1305/$arch"
mkdir -p "$out"
node corpora/chacha20-poly1305/run.mjs "$root" oracle > "$out/oracle.jsonl"
for order in forward reverse; do
  node corpora/chacha20-poly1305/run.mjs "$root/v8" "$order" "$out/oracle.jsonl" > "$out/v8-$order.jsonl"
  bun corpora/chacha20-poly1305/run.mjs "$root/jsc" "$order" "$out/oracle.jsonl" > "$out/jsc-$order.jsonl"
  "$wago" "$root/wago" "$out/oracle.jsonl" "$order" "$revision" > "$out/wago-$order.jsonl"
done
