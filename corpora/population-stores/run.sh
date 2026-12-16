#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, verify, verify-profile or measure}
arch=${2:?arm64 or x64}
out=build/population-stores/$arch
suite=population-stores
profiles="plain control hand simd gp mixed"
experiment=${AS_SIMD_POPULATION_STORE_EXPERIMENT:-0}
if [ "$experiment" = 1 ]; then
  out=build/population-store-schedules/$arch
  suite=population-store-schedules
  profiles="$profiles words mixed-words staged-words"
fi
revision=${AS_SIMD_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
if [ "$action" = build ] || [ "$action" = verify ]; then
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    mkdir -p "$dir"
    for profile in $profiles; do
      source=index
      mode=0
      set -- --transform ./transform
      case "$profile" in
        plain) set -- ;;
        hand) source=hand; set -- ;;
        control) ;;
        *) mode=$profile ;;
      esac
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_POPULATION_STORES="$mode" WAGO_PLUGINS= \
        node_modules/.bin/asc "corpora/population-stores/$source.ts" --config none --enable simd \
          --exportRuntime -O3 "$@" -o "$dir/$profile.wasm"
    done
    node corpora/population-stores/check.mjs "$dir" $profiles
    if [ "$experiment" = 1 ]; then
      mkdir -p "$dir/offsets"
      AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" AS_SIMD_POPULATION_STORES=staged-words WAGO_PLUGINS= \
        node_modules/.bin/asc corpora/population-stores/offsets.ts --config none --enable simd \
          --exportRuntime -O3 --transform ./transform -o "$dir/offsets/staged-words.wasm"
      node corpora/population-stores/check.mjs "$dir/offsets" --offsets staged-words
    fi
  done
  if [ "$action" = verify ]; then exit; fi
  node --input-type=module - "$out/input.bin" <<'NODE'
import { writeFileSync } from "node:fs";
let state = 0x724231d9;
const fixture = Uint8Array.from({ length: 65536 }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
writeFileSync(process.argv[2], fixture);
NODE
  sh corpora/json-as/digit-runs/build-wago.sh "$out/runner" corpora/stream-order/wago.go "$revision"
  exit
fi
if [ "$action" = verify-profile ]; then
  unset AS_SIMD_POPULATION_STORES
  for engine in v8 jsc wago; do
    dir="$out/$engine"
    expected=simd
    if [ "$arch" = x64 ] && [ "$engine" != wago ]; then expected=mixed; fi
    AS_SIMD_TARGET="$arch" AS_SIMD_ENGINE="$engine" WAGO_PLUGINS= \
      node_modules/.bin/asc corpora/population-stores/index.ts --config none --enable simd \
        --exportRuntime -O3 --transform ./transform -o "$dir/selected.wasm"
    cmp "$dir/selected.wasm" "$dir/$expected.wasm"
  done
  exit
fi
test "$action" = measure
if [ "$experiment" = 1 ]; then
  for phase in 0 1; do
    AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$out/phase-$phase" AS_SIMD_PAIRED_BASELINES="plain hand simd mixed" \
      sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" words mixed-words staged-words
  done
else
  exec sh corpora/measure-paired-streams.sh "$out" "$suite" "$revision" simd gp mixed
fi
