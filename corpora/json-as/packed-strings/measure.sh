#!/bin/sh
set -eu
arch=$1
out=$2
wago=$3
root=${JSON_PACKED_ROOT:-build/json-packed-strings}
payloads="$root/upstream/assembly/__benches__/payloads"
models="$root/models"
fixtures=${JSON_PACKED_MODELS:-canada citm_catalog twitter}
revision=${JSON_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
jsFixtures="$fixtures raw"
phase=
if [ "${JSON_PACKED_SERIALIZE_ONLY:-0}" = 1 ]; then
  jsFixtures=$fixtures
  phase=--serialize-only
fi
mkdir -p "$out"

if [ "${JSON_MEASURE:-both}" != wago ]; then
  for order in forward reverse; do
    for runtime in node bun; do
      case "$runtime" in node) engine=v8;; bun) engine=jsc;; esac
      dir="$root/$arch/$engine"
      for mode in ${JSON_PACKED_PROFILES:-plain gp simd both}; do
        for model in $jsFixtures; do
          if [ "$mode" = quoted-plain ]; then
            control="$dir/$model-plain.wasm"
            candidate="$dir/$model-quoted.wasm"
          else
            control="$dir/$model-control.wasm"
            candidate="$dir/$model-$mode.wasm"
          fi
          if [ "$order" = forward ]; then set -- "$control" "$candidate"
          else set -- "$candidate" "$control"; fi
          if [ "$model" = raw ]; then
            "$runtime" corpora/json-as/packed-strings/run.mjs "$@" "$payloads/twitter.min.json" \
              > "$out/$engine-$model-$mode-$order.jsonl"
          else
            "$runtime" corpora/json-as/models.mjs "$@" "$payloads/$model.min.json" --schema="$models/$model.schema.json" $phase \
              > "$out/$engine-$model-$mode-$order.jsonl"
          fi
        done
      done
    done
  done
fi
if [ "${JSON_MEASURE:-both}" != js ]; then
  for order in forward reverse; do
    for model in ${JSON_WAGO_MODELS:-$fixtures}; do
      AS_SIMD_JSON_PHASE=serialize "$wago" "$root/$arch/wago" "$payloads" "$order" "$revision" \
        "$model" ${JSON_WAGO_PROFILES:-plain control gp simd both} > "$out/wago-$model-$order.jsonl"
    done
  done
fi
