#!/bin/sh
set -eu
root=$(cd "${AS_SIMD_CLASSIC_DIR:-build/json-classic}" && pwd)
upstream="$root/upstream"
models="$root/models"
inputs="$upstream/assembly/__benches__/payloads"
out="$root/first-lane"
mkdir -p "$out"
workloads="citm_catalog github_events poet twitter"
layouts="citm_catalog.min github_events.min poet.min twitter.min twitter.pretty"
case "${1:-}" in
  build)
    shift
    if [ "$#" = 0 ]; then set -- $workloads; fi
    for model do
      cp "$models/$model-native.wasm" "$out/$model-native.wasm"
      for engine in v8 jsc wago; do
        for mode in ${AS_SIMD_FIRST_LANE_BUILD_MODES:-control branch packed}; do
          path="$out/$model-$engine-$mode.wasm"
          AS_SIMD_FIRST_LANE_WORDS="$mode" AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" \
            JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
            node_modules/.bin/asc "$models/$model.ts" --config none --enable simd --exportRuntime \
              -O3 --enable bulk-memory --noAssert --uncheckedBehavior always \
              --transform "$upstream/transform" --transform ./transform -o "$path.tmp"
          wasm-opt "$path.tmp" -o "$path" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
            --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
            --enable-sign-ext --enable-mutable-globals
          rm "$path.tmp"
        done
      done
    done
    ;;
  measure)
    results=${2:?results directory}
    wago=${3:?Wago runner}
    revision=${4:?Wago revision}
    mkdir -p "$results"
    snapshot() {
      node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
    }
    snapshot > "$results/host-start.json"
    for fixture in $layouts; do
      model=${fixture%.*}
      layout=${fixture##*.}
      input="$inputs/$fixture.json"
      for order in forward reverse; do
        for engine in v8 jsc; do
          case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
          for pair in native:control control:branch control:packed; do
            before=${pair%:*}
            after=${pair#*:}
            left="$out/$model-$engine-$before.wasm"
            if [ "$before" = native ]; then left="$out/$model-native.wasm"; fi
            set -- "$left" "$out/$model-$engine-$after.wasm"
            if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
            "$runtime" corpora/json-as/models.mjs "$@" "$input" \
              "--schema=$models/$model.schema.json" --validate \
              > "$results/$fixture-$engine-$before-$after-$order.jsonl"
          done
        done
        file="$results/$fixture-wago-$order"
        if AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=all \
          "$wago" "$out" "$inputs" "$order" "$revision" "$model" \
            native wago-control wago-branch wago-packed > "$file.jsonl" 2> "$file.error"; then
          rm "$file.error"
        else
          rm "$file.jsonl"
        fi
      done
    done
    snapshot > "$results/host-end.json"
    ;;
  *) exit 2 ;;
esac
