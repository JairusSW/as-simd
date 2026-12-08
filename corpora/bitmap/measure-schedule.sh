#!/bin/sh
set -eu
dir=$1
input=$2
out=$3
wago=$4
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
uname -a > "$out/host.txt"
ps -eo pcpu,comm --sort=-pcpu | head -12 >> "$out/host.txt"
for order in forward reverse; do
  for size in 65536 1048576; do
    AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$dir/wago" "$input" "$order" "$revision" bitmap-schedule \
      > "$out/hub-bitmap-schedule-wago-$order-$size.jsonl"
    for engine in node bun; do
      if [ "$engine" = node ]; then hint=v8; else hint=jsc; fi
      for profile in plain cursor group mixed words wide relative; do
        base="$dir/$hint/control.wasm"
        candidate="$dir/$hint/$profile.wasm"
        if [ "$order" = reverse ]; then set -- "$candidate" "$base"
        else set -- "$base" "$candidate"; fi
        "$engine" corpora/applications/run.mjs "$@" "$input" "$size" \
          > "$out/hub-bitmap-schedule-$engine-$profile-$order-$size.jsonl"
      done
    done
  done
done
ps -eo pcpu,comm --sort=-pcpu | head -12 >> "$out/host.txt"
