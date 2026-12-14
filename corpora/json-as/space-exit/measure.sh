#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=${AS_SIMD_SPACE_EXIT_DIR:-build/json-space-exit-current}
results=${1:?results directory}
wago=${2:?Wago Classic runner}
mode=${3:-measure}
case "$mode" in measure|check) ;; *) exit 2 ;; esac
models="$root/models"
inputs="$root/upstream/assembly/__benches__/payloads"
revision=40aa8e2f4d6be40040bc2dca142cf85482c389a0
export WAGO_RAILIR_DISABLE=1 WAGO_ARM64_NO_X8PIN=1

snapshot() {
  node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))'
}
if [ "$mode" = measure ]; then
  mkdir -p "$results"
  snapshot > "$results/host-start.json"
fi
for model in twitter canada poet; do
  for layout in min pretty; do
    fixture="$model.$layout"
    if [ "$mode" = check ]; then
      AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=all AS_SIMD_JSON_CHECK_REPEATS=32 \
        "$wago" "$models" "$inputs" check "$revision" "$model" native space-0-wago space-mask-wago space-word-wago
      continue
    fi
    for order in forward reverse; do
      for runtime in node bun; do
        engine=v8
        if [ "$runtime" = bun ]; then engine=jsc; fi
        for pair in native:0 native:mask native:word 0:mask 0:word; do
          base=${pair%:*}
          candidate=${pair#*:}
          baseline="$models/$model-space-$base-$engine.wasm"
          if [ "$base" = native ]; then baseline="$models/$model-native.wasm"; fi
          set -- "$baseline" "$models/$model-space-$candidate-$engine.wasm"
          if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
          "$runtime" corpora/json-as/models.mjs "$@" "$inputs/$fixture.json" \
            "--schema=$models/$model.schema.json" --validate \
            > "$results/$fixture-$engine-$base-$candidate-$order.jsonl"
        done
      done
      snapshot > "$results/$fixture-wago-$order-host.json"
      capture="$results/$fixture-wago-$order"
      if AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=all \
          "$wago" "$models" "$inputs" "$order" "$revision" "$model" native space-0-wago space-mask-wago space-word-wago \
          > "$capture.jsonl" 2> "$capture.error"; then
        rm "$capture.error"
      else
        mv "$capture.jsonl" "$capture.partial.jsonl"
        printf 'Wago failed on %s in %s order\n' "$fixture" "$order" >&2
      fi
    done
  done
done
if [ "$mode" = measure ]; then snapshot > "$results/host-end.json"; fi
