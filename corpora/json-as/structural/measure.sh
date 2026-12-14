#!/bin/sh
set -eu
arch=$1
inputs=$2
out=$3
wago=$4
shift 4
if [ "$#" -eq 0 ]; then
  set -- canada citm_catalog twitter escapes brackets
  case "${JSON_STRUCTURAL_SWEEP:-}" in
    half) set -- "$@" twitter_child ;;
    half-tail) set -- "$@" canada_child citm_catalog_child twitter_child ;;
    prefix|prefix-select) set -- "$@" canada_children citm_catalog_children twitter_children \
      canada_short_children citm_catalog_short_children twitter_short_children ;;
  esac
fi
fixtures="$*"
root=build/json-structural/$arch
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
control_mode=control
trials="plain swar escapes bits"
suite=json-structural
case "${JSON_STRUCTURAL_SWEEP:-default}" in
  default) ;;
  experiments)
    control_mode=bits
    trials="subtract classify compact"
    suite=json-structural-experiments
    ;;
  sparse-events)
    control_mode=bits
    trials="plain empty sparse leading"
    suite=json-structural-sparse-events
    ;;
  sparse-qualification)
    trials="plain auto-sparse"
    suite=json-structural-sparse-qualification
    ;;
  depth)
    control_mode=auto-bits
    trials="plain auto-depth"
    suite=json-structural-depth
    ;;
  half|half-tail)
    control_mode=shipping
    trials="plain auto-$JSON_STRUCTURAL_SWEEP"
    suite=json-structural-$JSON_STRUCTURAL_SWEEP
    ;;
  prefix|prefix-select)
    root=build/json-structural/prefix/$arch
    control_mode=default
    trials="plain auto-half-prefix auto-half-prefix-first"
    if [ "$JSON_STRUCTURAL_SWEEP" = prefix-select ]; then trials="plain auto-half-prefix-select"; fi
    suite=json-structural-$JSON_STRUCTURAL_SWEEP
    ;;
  late-events)
    control_mode=default
    trials="plain classify auto-late auto-lut"
    suite=json-structural-late-events
    ;;
  polyfill|words)
    control_mode=plain
    trials=$JSON_STRUCTURAL_SWEEP
    suite=json-structural-$JSON_STRUCTURAL_SWEEP
    ;;
  words-vs-polyfill)
    control_mode=polyfill
    trials=words
    suite=json-structural-words-vs-polyfill
    ;;
  words-packed)
    control_mode=words
    trials="plain words-packed"
    suite=json-structural-words-packed
    ;;
  words-wago)
    root="build/json-structural/wago-qualified/$arch"
    trials=""
    suite=json-structural-words-packed
    ;;
  *) exit 2 ;;
esac
input_file() {
  case "$1" in
    *_children) printf '%s/%s.bin' "$inputs" "$1" ;;
    *) printf '%s/%s.utf16le' "$inputs" "$1" ;;
  esac
}
mkdir -p "$out"
if [ -n "$trials" ]; then
  for order in forward reverse; do
    for fixture in $fixtures; do
      input=$(input_file "$fixture")
      for runtime in node bun; do
        case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
        for mode in $trials; do
          control="$root/$engine/$control_mode.wasm"
          trial="$root/$engine/$mode.wasm"
          if [ "$order" = forward ]; then set -- "$control" "$trial"
          else set -- "$trial" "$control"; fi
          "$runtime" corpora/json-as/structural/run.mjs "$input" "$@" > "$out/$engine-$fixture-$mode-$order.jsonl"
        done
      done
    done
  done
fi
for order in forward reverse; do
  case "$suite" in
    json-structural-late-events|json-structural-half|json-structural-half-tail|json-structural-prefix*)
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
        > "$out/wago-$order-host.json"
      ;;
  esac
  for fixture in $fixtures; do
    input=$(input_file "$fixture")
    "$wago" "$root/wago" "$input" "$order" "$revision" "$suite" > "$out/wago-$fixture-$order.jsonl"
  done
done
