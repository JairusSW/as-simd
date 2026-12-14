#!/bin/sh
set -eu
arch=$1
payload=$2
out=$3
engine=$4
wago=$5
shift 5
if [ "$#" -eq 0 ]; then set -- 65536 1048576; fi
root="${AS_SIMD_COHORT_DIR:-build/current-cohort/$arch}"
case "$engine" in
  v8) runtime=node ;;
  jsc) runtime=bun ;;
  wago) ;;
  *) exit 2 ;;
esac
mkdir -p "$out"
sizes="$*"
round_bytes=${AS_SIMD_COHORT_ROUND_BYTES:-33554432}
swar_round_bytes=${AS_SIMD_COHORT_SWAR_ROUND_BYTES:-$round_bytes}
direct_swar=${AS_SIMD_COHORT_DIRECT_SWAR:-0}
if [ "$direct_swar" = 1 ]; then
  test "${AS_SIMD_COHORT_SWAR:-0}" = 1
  test "${AS_SIMD_COHORT_SWAR_ONLY:-0}" = 0
fi
optimized=$engine
if [ "${AS_SIMD_COHORT_PORTABLE:-0}" = 1 ]; then optimized=portable; fi
for size in $sizes; do
  for order in forward reverse; do
    if [ "$engine" = wago ]; then
      receipt="$out/wago-$order-$size.jsonl"
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$wago" "$root" "$payload" "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 current-cohort > "$receipt"
      continue
    fi
    profiles="plain hand"
    if [ "${AS_SIMD_COHORT_SWAR:-0}" = 1 ]; then profiles="$profiles polyfill swar"; fi
    if [ "$direct_swar" = 1 ]; then profiles="$profiles swar-plain swar-hand"; fi
    if [ "${AS_SIMD_COHORT_SWAR_ONLY:-0}" = 1 ]; then profiles=swar; fi
    alternatives=${AS_SIMD_COHORT_ALTERNATIVES:-}
    if [ -n "$alternatives" ]; then
      test "${AS_SIMD_COHORT_SWAR_ONLY:-0}" = 0
      profiles="$profiles $(printf '%s' "$alternatives" | tr , ' ')"
    fi
    for profile in $profiles; do
      work=$round_bytes
      case "$profile" in
        swar) set -- "$root/polyfill.wasm" "$root/swar-$optimized.wasm"; work=$swar_round_bytes ;;
        swar-plain|swar-hand)
          set -- "$root/${profile#swar-}.wasm" "$root/swar-$optimized.wasm"
          work=$swar_round_bytes
          ;;
        plain|hand|polyfill) set -- "$root/$profile.wasm" "$root/$optimized.wasm";;
        *) set -- "$root/$optimized.wasm" "$root/$profile.wasm";;
      esac
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      receipt="$out/$engine-$profile-$order-$size.jsonl"
      "$runtime" corpora/applications/run.mjs "$@" "$payload" "$size" "$work" > "$receipt"
    done
  done
done
