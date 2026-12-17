#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
arch=${1:?arm64 or x64}
action=${2:?build, measure, build-selected or measure-selected}
root="build/neutral-copy-resume/$arch"
export AS_SIMD_BITWISE_SUITE=neutral-copy-resume

case "$action" in
  build-selected|measure-selected) root="build/neutral-copy-selected/$arch" ;;
esac
if [ "$action" = build-selected ]; then
  test "$arch" = x64
  dir="$root/v8"
  mkdir -p "$dir"
  for profile in plain control selected; do
    set -- --transform ./transform
    case "$profile" in
      plain) set -- ;;
      control) export AS_SIMD_NEUTRAL_COPY=0 ;;
      selected) unset AS_SIMD_NEUTRAL_COPY ;;
    esac
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE=v8 node_modules/.bin/asc corpora/bitmap/neutral-copy.ts \
      --config none --enable simd -O3 --exportRuntime "$@" -o "$dir/$profile.wasm"
  done
  node corpora/stream-order/traps.mjs --large-groups --sparse-inputs --neutral-copy \
    "$dir/plain.wasm" "$dir/control.wasm" "$dir/selected.wasm"
  exit
fi

if [ "$action" = build ]; then
  AS_SIMD_BITWISE_MODULES="$root/modules" sh corpora/bitmap/build-sparse.sh "$arch"
  for engine in v8 jsc wago; do
    ln -sfn "modules/$arch/$engine" "$root/$engine"
  done
  exit
fi
unset AS_SIMD_INPUT_ALIAS AS_SIMD_INPUT_SPANS AS_SIMD_OUTPUT_SKEW AS_SIMD_FORWARD_OVERLAP
node corpora/saturating-mix/packed/pcm.mjs "$root/pcm"
if [ "$action" = measure-selected ]; then
  for bytes in 65536 1048576; do
    for layout in late dense; do
      input="$root/pcm/$bytes-$layout.pcm"
      if [ "$layout" = late ]; then
        node corpora/bitmap/sparse-input.mjs "$root/pcm/tone.pcm" "$input" "$bytes" 0 audio-dense-head
      else
        node corpora/bitmap/sparse-input.mjs "$root/pcm/tone.pcm" "$input" "$bytes" 100 audio
      fi
      for placement in separate first-input; do
        unset AS_SIMD_OUTPUT_ALIAS
        if [ "$placement" = first-input ]; then export AS_SIMD_OUTPUT_ALIAS=first-input; fi
        for phase in 0 1; do
          results="$root/results/$placement/$layout/$bytes/phase-$phase"
          mkdir -p "$results"
          for baseline in plain control; do
            for order in forward reverse; do
              set -- "$baseline" selected
              if [ "$order" = reverse ]; then set -- selected "$baseline"; fi
              AS_SIMD_BUFFER_PHASE="$phase" node corpora/applications/run.mjs \
                "$root/v8/$1.wasm" "$root/v8/$2.wasm" "$input" "$bytes" 4194304 \
                > "$results/v8-$bytes-$baseline-selected-$order.jsonl"
            done
          done
        done
      done
    done
  done
  exit
fi
test "$action" = measure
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
