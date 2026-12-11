#!/bin/sh
set -eu
arch=$1
twitter=$2
out=$3
wago=$4
root=build/mask-helpers
modules="$root/$arch"
fixtures="twitter pcm16"
controls="plain control hand"
candidate=auto
suite=word-mask-helpers
if [ "${MASK_HELPERS_SWEEP:-helpers}" = ranges ]; then
  fixtures=pcm16
  controls="plain auto hand"
  candidate=range
  suite=word-mask-ranges
fi
if [ "${MASK_HELPERS_SWEEP:-helpers}" = simd-ranges ]; then
  fixtures=pcm16
  controls="plain simd-control hand"
  candidate=simd-range
  suite=simd-mask-ranges
fi
if [ "${MASK_HELPERS_SWEEP:-helpers}" = pcm-mix ]; then
  fixtures=pcm16
  controls="pcm-simd pcm-mix2 pcm-gp"
  candidate=pcm-mix1
  suite=pcm-mask-mix
fi
mkdir -p "$out"
for order in forward reverse; do
  for fixture in $fixtures; do
    if [ "$fixture" = twitter ]; then payload=$twitter; else payload="$root/pcm16.bin"; fi
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      for profile in $controls; do
        baseline="$modules/$profile.wasm"
        trial="$modules/$candidate.wasm"
        if [ "$order" = forward ]; then set -- "$baseline" "$trial"
        else set -- "$trial" "$baseline"; fi
        receipt="$out/$engine-$fixture-$profile-$order.jsonl"
        "$runtime" corpora/applications/run.mjs "$@" "$payload" 65536 4194304 > "$receipt"
      done
    done
    receipt="$out/wago-$fixture-$order.jsonl"
    "$wago" "$modules" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$receipt"
  done
done
