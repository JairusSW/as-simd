#!/bin/sh
set -eu
dir=$1
payloads=$2
out=$3
wago=$4
batch=$5
shift 5
profiles="${*:-hand lazy}"
wago_profiles=
for profile in $profiles; do
  if [ "$profile" != plain ]; then wago_profiles="$wago_profiles $profile"; fi
done
mkdir -p "$out"
cp "$dir/plain.wasm" "$dir/wago/plain.wasm"
export UTF_BENCH_SURROGATES=1 UTF_BENCH_DECODE_ONLY=1
host="$out/hub-utf-surrogate-mask-$batch-host.txt"
ps -eo pcpu,comm --sort=-pcpu | head -12 > "$host"
for order in forward reverse; do
  for engine in node bun; do
    if [ "$engine" = node ]; then hint=v8; else hint=jsc; fi
    for profile in $profiles; do
      a="$dir/$hint/control.wasm"
      b="$dir/$hint/$profile.wasm"
      if [ "$profile" = plain ]; then b="$dir/plain.wasm"; fi
      if [ "$order" = reverse ]; then set -- "$b" "$a"; else set -- "$a" "$b"; fi
      "$engine" corpora/utf-as/run.mjs "$@" > "$out/hub-utf-surrogate-mask-$engine-$profile-synthetic-$order.jsonl"
      UTF_BENCH_PAYLOADS="$payloads" "$engine" corpora/utf-as/run.mjs "$@" > "$out/hub-utf-surrogate-mask-$engine-$profile-documents-$order.jsonl"
    done
  done
  "$wago" "$dir/wago" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
    plain control $wago_profiles > "$out/hub-utf-surrogate-mask-wago-$batch-$order.jsonl"
done
ps -eo pcpu,comm --sort=-pcpu | head -12 >> "$host"
