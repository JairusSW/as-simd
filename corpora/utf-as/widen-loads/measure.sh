#!/bin/sh
set -eu
dir=$1
payloads=$2
out=$3
host=$4
arch=$5
wago=$6
shift 6
profiles="${*:-zip-high zip-both load load-test plain}"
mkdir -p "$out"
export UTF_BENCH_DECODE_ONLY=1 UTF_BENCH_SURROGATES=1
batch=layouts
if [ "$#" -eq 1 ]; then batch=$1; fi
if [ "$profiles" = "reentry adaptive" ]; then batch=resume; fi
late=0
case "$batch" in resume|fused|fused-plain) late=1;; esac
if [ -n "$wago" ]; then
  ps -eo pcpu,comm --sort=-pcpu | head -12 > "$out/$host-utf-widen-$batch-host.txt"
fi
for order in forward reverse; do
  for engine in node bun; do
    if [ "$engine" = node ]; then hint=v8; else hint=jsc; fi
    for profile in $profiles; do
      control="$dir/$arch-$hint/control.wasm"
      candidate="$dir/$arch-$hint/$profile.wasm"
      if [ "$profile" = plain ]; then candidate="$dir/plain.wasm"; fi
      if [ "$profile" = zip-auto ]; then control="$dir/$arch-$hint/zip-both.wasm"; fi
      if [ "$profile" = auto-plain ]; then
        control="$dir/plain.wasm"
        candidate="$dir/$arch-$hint/auto-prefix.wasm"
      fi
      if [ "$profile" = auto-hand ]; then
        control="$dir/$arch-$hint/four-prefix.wasm"
        candidate="$dir/$arch-$hint/auto-prefix.wasm"
      fi
      if [ "$batch" = resume ]; then control="$dir/$arch-$hint/auto-prefix.wasm"; fi
      if [ "$profile" = fused ] && [ "$arch" = arm64 ]; then control="$dir/$arch-$hint/auto-prefix.wasm"; fi
      if [ "$profile" = fused-plain ]; then
        control="$dir/plain.wasm"
        candidate="$dir/$arch-$hint/fused.wasm"
      fi
      if [ "$order" = reverse ]; then set -- "$candidate" "$control"
      else set -- "$control" "$candidate"; fi
      "$engine" corpora/utf-as/run.mjs "$@" > "$out/$host-utf-widen-$engine-$profile-synthetic-$order.jsonl"
      UTF_BENCH_PAYLOADS="$payloads" "$engine" corpora/utf-as/run.mjs "$@" \
        > "$out/$host-utf-widen-$engine-$profile-documents-$order.jsonl"
      if [ "$late" = 1 ]; then
        UTF_BENCH_LATE_RUNS=1 "$engine" corpora/utf-as/run.mjs "$@" \
          > "$out/$host-utf-widen-$engine-$profile-late-$order.jsonl"
      fi
    done
  done
  if [ -n "$wago" ]; then
    cp "$dir/plain.wasm" "$dir/$arch-wago/plain.wasm"
    control=control
    candidates=$profiles
    if [ "$batch" = zip-auto ]; then control=zip-both; fi
    if [ "$batch" = auto-plain ]; then
      control=plain
      candidates=auto-prefix
    fi
    if [ "$batch" = auto-hand ]; then
      control=four-prefix
      candidates=auto-prefix
    fi
    if [ "$batch" = resume ]; then
      control=auto-prefix
    fi
    if [ "$batch" = fused-plain ]; then
      control=plain
      candidates=fused
    fi
    UTF_BENCH_LATE_RUNS="$late" "$wago" "$dir/$arch-wago" "$payloads" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 \
      "$control" $candidates > "$out/$host-utf-widen-wago-$batch-$order.jsonl"
  fi
done
if [ -n "$wago" ]; then
  ps -eo pcpu,comm --sort=-pcpu | head -12 >> "$out/$host-utf-widen-$batch-host.txt"
fi
