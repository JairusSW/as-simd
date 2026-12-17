#!/bin/sh
set -eu
target=${1:?target architecture}
fixture=${2:?record fixture}
out=${3:?result directory}
length=${4:-65536}
profile_set=${5:-full}
root=${AS_SIMD_EQUALITY_MODULES:-build/corpora/vector-equality}
mkdir -p "$out"
controls="plain direct control hand"
candidate=auto
suite=full-equality
if [ "$profile_set" = sampled ] || [ "$profile_set" = sampled-helpers ]; then
  controls="plain control hand native-auto"
  suite=sampled-equality
fi
if [ "$profile_set" = sampled-mixed ]; then
  controls="plain native-auto swar-auto vector4 gp4"
  candidate=mixed4
  suite=sampled-equality-mixed
fi
if [ "$profile_set" = sampled-auto-mixed ]; then
  controls="plain native-auto swar-auto mixed4 words8"
  candidate=mixed8
  suite=sampled-equality-auto-mixed
fi
if [ "$profile_set" = sampled-adaptive ]; then
  controls="plain native-auto swar-auto mixed8 shuffle4 narrow8"
  candidate=field-adaptive
  suite=sampled-equality-adaptive
fi
if [ "$profile_set" = sparse-fields ]; then
  controls="plain narrow8 mixed8"
  candidate=words8
  suite=sampled-equality-sparse
fi
if [ "$profile_set" = sparse-fields-selected ]; then
  controls="plain shipping"
  candidate=selected
  suite=sampled-equality-sparse-selected
fi
if [ "$profile_set" = sparse-fields-trimmed ]; then
  controls="plain words8 hand"
  candidate=trim8
  suite=sampled-equality-sparse-trimmed
fi
if [ "$profile_set" = sparse-fields-trim32 ]; then
  controls="plain words8 hand trim8"
  candidate=trim32
  suite=sampled-equality-sparse-trim32
fi
if [ "$profile_set" = sparse-fields-candidates ]; then
  controls="plain shipping hand mixed8"
  candidate=trim32
  suite=sampled-equality-sparse-candidates
fi
for order in forward reverse; do
  for engine in ${AS_SIMD_EQUALITY_JS_ENGINES-v8 jsc}; do
    runner=node
    if [ "$engine" = jsc ]; then runner=${AS_SIMD_BUN:-bun}; fi
    modules="$root/$profile_set-$target-$engine"
    for control in $controls; do
      set -- "$modules/$control.wasm" "$modules/$candidate.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-$control-$order.jsonl"
    done
    if [ "$suite" = sampled-equality ]; then
      set -- "$modules/plain.wasm" "$modules/native-auto.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-native-plain-$order.jsonl"
    fi
    if [ "$suite" = sampled-equality-auto-mixed ] || [ "$suite" = sampled-equality-adaptive ]; then
      alternative=words8
      capture=words
      if [ "$suite" = sampled-equality-adaptive ]; then alternative=shuffle4; capture=shuffle4; fi
      set -- "$modules/native-auto.wasm" "$modules/$alternative.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-native-$capture-$order.jsonl"
    fi
    if [ "$suite" = sampled-equality-adaptive ]; then
      set -- "$modules/narrow8.wasm" "$modules/mixed8.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-mixed-narrow8-$order.jsonl"
    fi
    if [ "$suite" = sampled-equality-sparse-candidates ]; then
      set -- "$modules/shipping.wasm" "$modules/mixed8.wasm"
      if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
      "$runner" corpora/applications/run.mjs "$@" "$fixture" "$length" 4194304 \
        > "$out/$engine-shipping-mixed8-$order.jsonl"
    fi
  done
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
    > "$out/wago-$order-host.json"
  AS_SIMD_STREAM_SWEEP_BYTES="$length" "${AS_SIMD_EQUALITY_WAGO:-$root/full-wago-runner/wago}" "$root/$profile_set-$target-wago" "$fixture" \
    "$order" 227dfd64ddb3760ae8547eb69a27da38c6cd8676 "$suite" > "$out/wago-$order.jsonl"
done
