#!/bin/sh
set -eu
arch=$1
payload=$2
out=$3
wago=${4:-}
revision=${WAGO_STREAM_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
root=${AS_SIMD_ROTATE_ROOT:-build/rotate-chains}
lengths=65536
suite=rotate-chains
round_bytes=16777216
if [ "${AS_SIMD_ROTATE_VARIABLE:-0}" = 1 ]; then round_bytes=4194304; fi
if [ "${AS_SIMD_ROTATE_MEMORY_SWEEP:-0}" = 1 ]; then
  lengths="1024 65536 1048576"
  suite=rotate-memory
fi
if [ "${AS_SIMD_ROTATE_PIPELINE_SWEEP:-0}" = 1 ]; then
  lengths="65536 1048576"
  suite=rotate-pipeline
  round_bytes=4194304
fi
mkdir -p "$out"
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/host.json"
for length in $lengths; do
  suffix=
  if [ "$suite" != rotate-chains ]; then suffix="-$length"; fi
  for order in forward reverse; do
    for engine in node bun; do
      profile=v8
      if [ "$engine" = bun ]; then profile=jsc; fi
      dir="$root/$arch-$profile"
      comparisons="plain:mixed control:mixed control:gp hand:gp"
      if [ "$suite" = rotate-memory ]; then
        comparisons="$comparisons plain:gp gp:gp-load gp:gp-store gp:gp-both plain:auto hand:auto control:auto"
        if [ "${AS_SIMD_ROTATE_DEFAULTS_ONLY:-0}" = 1 ]; then
          comparisons="plain:auto hand:auto control:auto"
        fi
      elif [ "$arch" = x64 ] || [ "${AS_SIMD_ROTATE_VARIABLE:-0}" = 1 ] || [ "${AS_SIMD_ROTATE_BYTES:-0}" = 1 ]; then
        comparisons="$comparisons plain:auto control:auto hand:auto"
      fi
      if [ "${AS_SIMD_ROTATE_BYTES:-0}" = 1 ]; then
        comparisons="$comparisons plain:control hand:mixed mixed:gp"
      fi
      if [ "$suite" = rotate-pipeline ]; then
        comparisons="plain:pipeline4 hand:pipeline4 auto:pipeline4 mixed:pipeline4 serial4:pipeline4 serial8:pipeline8"
      fi
      for comparison in $comparisons; do
        before=${comparison%:*}
        after=${comparison#*:}
        set -- "$dir/$before.wasm" "$dir/$after.wasm"
        if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
        "$engine" corpora/applications/run.mjs "$@" "$payload" "$length" "$round_bytes" \
          > "$out/$engine-$before-$after-$order$suffix.jsonl"
      done
    done
    if [ -n "$wago" ]; then
      AS_SIMD_STREAM_SWEEP_BYTES="$length" "$wago" "$root/$arch-wago" "$payload" "$order" "$revision" "$suite" \
        > "$out/wago-$order$suffix.jsonl"
    fi
  done
done
node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' > "$out/host-end.json"
