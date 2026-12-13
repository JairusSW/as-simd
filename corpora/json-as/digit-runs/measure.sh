#!/bin/sh
set -eu
arch=$1
out=$2
wago=$3
root=build/json-digits
suite=json-structural-digits
baseline=control
profiles="plain hybrid hybrid-mask hand"
if [ "${AS_SIMD_JSON_DIGIT_RUN_SWEEP:-0}" = 1 ]; then
  root=build/json-digit-streams
  suite=json-structural-digit-streams
  baseline=hybrid
  profiles="plain control stream narrow-run hand"
fi
if [ "${AS_SIMD_JSON_DIGIT_RUN_SWEEP:-0}" = pages ]; then
  root=build/json-digit-pages
  suite=json-structural-digit-pages
  baseline=hybrid
  profiles="plain page page-pair"
fi
if [ "${AS_SIMD_JSON_DIGIT_RUN_SWEEP:-0}" = probes ]; then
  root=build/json-digit-page-probes
  suite=json-structural-digit-probes
  baseline=hybrid
  profiles="plain page-once page-pair-once"
fi
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
mkdir -p "$out"
for order in forward reverse; do
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
    > "$out/$order-host.json"
  for path in "$root"/input/*.utf16le; do
    fixture=${path##*/}
    fixture=${fixture%.utf16le}
    for runtime in node bun; do
      case "$runtime" in node) engine=v8 ;; bun) engine=jsc ;; esac
      dir="$root/$arch/$engine"
      for profile in $profiles; do
        if [ "$order" = forward ]; then set -- "$baseline" "$profile"; else set -- "$profile" "$baseline"; fi
        "$runtime" corpora/json-as/structural/run.mjs "$path" "$dir/$1.wasm" "$dir/$2.wasm" \
          > "$out/$engine-$fixture-$profile-$order.jsonl"
      done
    done
    "$wago" "$root/$arch/wago" "$path" "$order" "$revision" "$suite" \
      > "$out/wago-$fixture-$order.jsonl"
  done
done
