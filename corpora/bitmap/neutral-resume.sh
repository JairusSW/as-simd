#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build or measure}
root="build/neutral-copy-resume/$arch"
export AS_SIMD_BITWISE_SUITE=neutral-copy-resume

if [ "$action" = build ]; then
  AS_SIMD_BITWISE_MODULES="$root/modules" sh corpora/bitmap/build-sparse.sh "$arch"
  for engine in v8 jsc wago; do
    ln -sfn "modules/$arch/$engine" "$root/$engine"
  done
  exit
fi
test "$action" = measure
unset AS_SIMD_INPUT_ALIAS AS_SIMD_INPUT_SPANS AS_SIMD_OUTPUT_SKEW AS_SIMD_FORWARD_OVERLAP
node corpora/saturating-mix/packed/pcm.mjs "$root/pcm"
for bytes in 65536 1048576; do
  for layout in silent late bursts dense; do
    case "$layout" in
      silent) density=0; input_kind=audio ;;
      late) density=0; input_kind=audio-dense-head ;;
      bursts) density=0; input_kind=audio-bursts ;;
      dense) density=100; input_kind=audio ;;
    esac
    input="$root/pcm/$bytes-$layout.pcm"
    node corpora/bitmap/sparse-input.mjs "$root/pcm/tone.pcm" "$input" "$bytes" "$density" "$input_kind"
    for placement in separate first-input; do
      unset AS_SIMD_OUTPUT_ALIAS
      if [ "$placement" = first-input ]; then export AS_SIMD_OUTPUT_ALIAS=first-input; fi
      AS_SIMD_PAIRED_SIZES="$bytes" AS_SIMD_PAIRED_PHASE=0 AS_SIMD_PAIRED_INPUT="$input" \
        AS_SIMD_PAIRED_RESULTS="$root/results/$placement/$layout/$bytes" AS_SIMD_PAIRED_BASELINES="plain control vector" \
        sh corpora/measure-paired-streams.sh "$root" neutral-copy-resume \
          227dfd64ddb3760ae8547eb69a27da38c6cd8676 resume resume-mixed
    done
  done
done
