#!/bin/sh
set -eu
fixture=corpora/json-as/coordinate-pairs
root=$(cd "${AS_SIMD_CLASSIC_DIR:-build/json-classic}" && pwd)
upstream="$root/upstream"
models="$root/models"
inputs="$upstream/assembly/__benches__/payloads"
out="$root/coordinate-pairs"
mkdir -p "$out"
case "${1:-}" in
  build)
    source="$models/canada-coordinate-pairs.ts"
    cat "$models/canada.ts" corpora/json-as/decimal-fold/coordinates.ts > "$source"
    for engine in v8 jsc wago; do
      for mode in native control lanes store; do
        set -- --transform "$upstream/transform"
        if [ "$mode" != native ]; then set -- "$@" --transform ./transform; fi
        case "$mode" in
          lanes|store) set -- "$@" --transform "./$fixture/schedule.mjs" ;;
        esac
        path="$out/canada-$engine-$mode.wasm"
        AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE="$engine" AS_SIMD_JSON_COORDINATE_PAIRS="$mode" \
          JSON_MODE=SIMD JSON_STRICT=true JSON_CACHE=0 \
          node_modules/.bin/asc "$source" --config none --enable simd --exportRuntime \
            -O3 --enable bulk-memory --noAssert --uncheckedBehavior always "$@" -o "$path.tmp" \
            2> "$path.log"
        wasm-opt "$path.tmp" -o "$path" -O4 -tnh -iit -ifwl -s 0 --enable-simd \
          --enable-bulk-memory --enable-nontrapping-float-to-int --enable-tail-call \
          --enable-sign-ext --enable-mutable-globals
      done
      for mode in lanes store; do
        if cmp -s "$out/canada-$engine-control.wasm" "$out/canada-$engine-$mode.wasm"; then
          echo "No changed Wasm for $engine $mode" >&2
          exit 1
        fi
      done
    done
    for layout in min pretty; do
      node corpora/json-as/decimal-fold/check-coordinates.mjs "$inputs/canada.$layout.json" "$out"/*.wasm
    done
    ;;
  measure)
    results=${2:?results directory}
    wago=${3:?Wago runner}
    revision=${4:?Wago revision}
    mkdir -p "$results"
    for layout in min pretty; do
      input="$inputs/canada.$layout.json"
      for engine in v8 jsc wago; do
        case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
        for pair in control-lanes control-store native-lanes native-store; do
          for order in forward reverse; do
            set -- "$engine-${pair%-*}" "$engine-${pair#*-}"
            file="$results/$layout-$engine-$pair-$order"
            if [ "$engine" = wago ]; then
              AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=parse \
                "$wago" "$out" "$inputs" "$order" "$revision" canada "$@" > "$file.jsonl" 2> "$file.error" && rm "$file.error" ||
                rm "$file.jsonl"
            else
              if [ "$order" = reverse ]; then set -- "$2" "$1"; fi
              "$runtime" corpora/json-as/models.mjs "$out/canada-$1.wasm" "$out/canada-$2.wasm" \
                "$input" "--schema=$models/canada.schema.json" --validate > "$file.jsonl"
            fi
          done
        done
      done
    done
    ;;
  *) exit 2 ;;
esac
