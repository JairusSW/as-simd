#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
runner=${1:?Wago stream runner}
arch=${2:-arm64}
export AS_SIMD_BITWISE_SUITE=neutral-copy
export AS_SIMD_BITWISE_MODULES=${AS_SIMD_BITWISE_MODULES:-build/neutral-copy}
export AS_SIMD_BUFFER_PHASE=${AS_SIMD_BUFFER_PHASE:-0}
unset AS_SIMD_INPUT_ALIAS AS_SIMD_OUTPUT_ALIAS AS_SIMD_INPUT_SPANS AS_SIMD_OUTPUT_SKEW
root=$AS_SIMD_BITWISE_MODULES
node corpora/saturating-mix/packed/pcm.mjs "$root/pcm"
for bytes in 65536 1048576; do
  for layout in silent islands handoff dense; do
    case "$layout" in
      silent) density=0; input_kind=audio ;;
      islands) density=1; input_kind=audio-runs ;;
      handoff) density=0; input_kind=audio-dense-tail ;;
      dense) density=100; input_kind=audio ;;
    esac
    out="$root/results/$arch/phase-$AS_SIMD_BUFFER_PHASE/$bytes/$layout"
    mkdir -p "$out"
    input="$out/input.pcm"
    node corpora/bitmap/sparse-input.mjs "$root/pcm/tone.pcm" "$input" "$bytes" "$density" "$input_kind"
    sh corpora/bitmap/measure-bitwise-groups.sh "$arch" "$input" "$out" "$runner" "$bytes"
    node corpora/bitmap/report-bitwise-groups.mjs "$arch" "$input" "$out" "$bytes" > "$out/summary.jsonl"
  done
done
