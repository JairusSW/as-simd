#!/bin/sh
set -eu
revision=05a114f0f7223ee59513ea6c56a856933496fa58
root=${AS_SIMD_CLASSIC_DIR:-build/json-classic}
upstream="$root/upstream"
models="$root/models"
inputs="$upstream/assembly/__benches__/payloads"
case "${1:-}" in
  build)
    source=$(cd "${JSON_AS_DIR:-../json-as}" && pwd)
    mkdir -p "$upstream"
    git -C "$source" archive "$revision" assembly bench lib transform package.json |
      tar -x -C "$upstream"
    ln -sfn "$source/node_modules" "$upstream/node_modules"
    export JSON_AS_DIR="$upstream" AS_SIMD_MODEL_OUT="$models" AS_SIMD_CLASSIC=1
    export AS_SIMD_MODEL_VARIANTS=native,classic-v8,classic-jsc,classic-wago
    node --input-type=module -e '
      import {readFileSync} from "node:fs";
      const {corpora} = JSON.parse(readFileSync(process.argv[1], "utf8"));
      for (const {name} of corpora) console.log(name);
    ' "$upstream/bench/simdjson/workloads.json" |
      xargs -n 1 -P "${AS_SIMD_CLASSIC_JOBS:-4}" node corpora/json-as/build-models.mjs
    sh "$0" optimize
    ;;
  optimize)
    for wasm in "$models"/*.wasm; do
      wasm-opt "$wasm" -o "$wasm.optimized" -O4 -tnh -iit -ifwl -s 0 \
        --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
        --enable-tail-call --enable-sign-ext --enable-mutable-globals
      mv "$wasm.optimized" "$wasm"
    done
    ;;
  measure)
    results=${2:?results directory}
    wago=${3:?Wago runner}
    wagoRevision=${AS_SIMD_CLASSIC_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
    mkdir -p "$results"
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$results/host-start.json"
    manifest="$upstream/bench/simdjson/workloads.json"
    fixtures=$(node --input-type=module -e '
      import {readFileSync} from "node:fs";
      const {corpora} = JSON.parse(readFileSync(process.argv[1], "utf8"));
      for (const {name, layouts} of corpora) for (const layout of layouts) console.log(name+"."+layout);
    ' "$manifest")
    for fixture in $fixtures; do
      model=${fixture%.*}
      layout=${fixture##*.}
      input="$inputs/$fixture.json"
      schema="$models/$model.schema.json"
      for order in forward reverse; do
        for engine in v8 jsc; do
          case "$engine" in v8) runtime=node ;; jsc) runtime=bun ;; esac
          main="$models/$model-native.wasm"
          auto="$models/$model-classic-$engine.wasm"
          if [ "$order" = forward ]; then set -- "$main" "$auto"; else set -- "$auto" "$main"; fi
          "$runtime" corpora/json-as/models.mjs "$@" "$input" "--schema=$schema" --validate \
            > "$results/$fixture-$engine-$order.jsonl"
        done
        if ! AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=all \
          "$wago" "$models" "$inputs" "$order" "$wagoRevision" \
            "$model" native classic-wago > "$results/$fixture-wago-$order.jsonl" \
            2> "$results/$fixture-wago-$order.error"; then
          rm "$results/$fixture-wago-$order.jsonl"
        else
          rm "$results/$fixture-wago-$order.error"
        fi
      done
    done
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$results/host-end.json"
    ;;
  *) exit 2 ;;
esac
