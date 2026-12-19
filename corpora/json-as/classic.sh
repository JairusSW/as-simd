#!/bin/sh
set -eu
revision=${AS_SIMD_CLASSIC_REVISION:-05a114f0f7223ee59513ea6c56a856933496fa58}
root=${AS_SIMD_CLASSIC_DIR:-build/json-classic}
upstream="$root/upstream"
models="$root/models"
inputs="$upstream/assembly/__benches__/payloads"
fixtures() {
  node --input-type=module -e '
    import {readFileSync} from "node:fs";
    const {corpora} = JSON.parse(readFileSync(process.argv[1], "utf8"));
    for (const {name, layouts} of corpora) for (const layout of layouts) console.log(name+"."+layout);
  ' "$upstream/bench/simdjson/workloads.json"
}
wagoRevision=${AS_SIMD_CLASSIC_WAGO_REVISION:-227dfd64ddb3760ae8547eb69a27da38c6cd8676}
control_profile() {
  if [ "${AS_SIMD_CLASSIC_MATCHED:-0}" = 1 ]; then printf 'control-%s' "$1"; else printf 'native'; fi
}
case "${1:-}" in
  build|prepare)
    source=$(cd "${JSON_AS_DIR:-../json-as}" && pwd)
    mkdir -p "$upstream"
    git -C "$source" archive "$revision" assembly bench lib transform package.json |
      tar -x -C "$upstream"
    ln -sfn "$source/node_modules" "$upstream/node_modules"
    export JSON_AS_DIR="$upstream" AS_SIMD_MODEL_OUT="$models" AS_SIMD_CLASSIC=1
    export AS_SIMD_MODEL_VARIANTS=native,classic-v8,classic-jsc,classic-wago
    if [ "$1" = prepare ]; then export AS_SIMD_MODEL_PREPARE_ONLY=1; fi
    node --input-type=module -e '
      import {readFileSync} from "node:fs";
      const {corpora} = JSON.parse(readFileSync(process.argv[1], "utf8"));
      for (const {name} of corpora) console.log(name);
    ' "$upstream/bench/simdjson/workloads.json" |
      xargs -n 1 -P "${AS_SIMD_CLASSIC_JOBS:-4}" node corpora/json-as/build-models.mjs
    if [ "$1" = build ]; then sh "$0" optimize; fi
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
    wago=${3:-}
    engines=${AS_SIMD_CLASSIC_ENGINES:-v8 jsc wago}
    set -- $engines
    [ "$#" -gt 0 ] || { echo 'Choose at least one engine' >&2; exit 2; }
    for engine in $engines; do
      case "$engine" in
        v8|jsc) ;;
        wago) : "${wago:?Wago runner}" ;;
        *) echo "Unknown engine: $engine" >&2; exit 2 ;;
      esac
    done
    mkdir -p "$results"
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$results/host-start.json"
    fixture_list=$(fixtures)
    for fixture in $fixture_list; do
      model=${fixture%.*}
      layout=${fixture##*.}
      input="$inputs/$fixture.json"
      schema="$models/$model.schema.json"
      for order in forward reverse; do
        for engine in $engines; do
          case "$engine" in
            v8) runtime=node ;;
            jsc) runtime=bun ;;
            wago)
              if ! AS_SIMD_JSON_LAYOUT="$layout" AS_SIMD_JSON_PHASE=all \
                "$wago" "$models" "$inputs" "$order" "$wagoRevision" \
                  "$model" "$(control_profile wago)" classic-wago > "$results/$fixture-wago-$order.jsonl" \
                  2> "$results/$fixture-wago-$order.error"; then
                rm "$results/$fixture-wago-$order.jsonl"
              else
                rm "$results/$fixture-wago-$order.error"
              fi
              continue ;;
          esac
          main="$models/$model-$(control_profile "$engine").wasm"
          auto="$models/$model-classic-$engine.wasm"
          if [ "$order" = forward ]; then set -- "$main" "$auto"; else set -- "$auto" "$main"; fi
          "$runtime" corpora/json-as/models.mjs "$@" "$input" "--schema=$schema" --validate \
            > "$results/$fixture-$engine-$order.jsonl"
        done
      done
    done
    node --input-type=module -e 'import {hostSnapshot} from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
      > "$results/host-end.json"
    ;;
  check-wago)
    wago=${2:?Wago runner}
    fixture_list=$(fixtures)
    for fixture in $fixture_list; do
      printf '%s: ' "$fixture"
      AS_SIMD_JSON_LAYOUT="${fixture##*.}" AS_SIMD_JSON_PHASE=all \
        "$wago" "$models" "$inputs" check "$wagoRevision" "${fixture%.*}" "$(control_profile wago)" classic-wago
    done
    ;;
  *) exit 2 ;;
esac
