#!/bin/sh
set -eu
arch=$1
twitter=$2
out=$3
wago=$4
root=build/mask-helpers
modules="$root/$arch"
mkdir -p "$out"
for order in forward reverse; do
  for fixture in twitter pcm16; do
    if [ "$fixture" = twitter ]; then payload=$twitter; else payload="$root/pcm16.bin"; fi
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for profile in plain control hand; do
        baseline="$modules/$profile.wasm"
        auto="$modules/auto.wasm"
        if [ "$order" = forward ]; then set -- "$baseline" "$auto"
        else set -- "$auto" "$baseline"; fi
        receipt="$out/$engine-$fixture-$profile-$order.jsonl"
        "$runtime" corpora/applications/run.mjs "$@" "$payload" 65536 4194304 > "$receipt"
      done
    done
    receipt="$out/wago-$fixture-$order.jsonl"
    "$wago" "$modules" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 word-mask-helpers > "$receipt"
  done
done
