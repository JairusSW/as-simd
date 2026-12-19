#!/bin/sh
set -eu
cd "$(dirname "$0")/../../.."
root=${AS_SIMD_CLASSIC_DIR:-build/json-classic-current}
upstream="$root/upstream"
models="$root/models"
optout="$root/no-digits"
fixtures() {
  node --input-type=module -e '
    import { readFileSync } from "node:fs";
    const { corpora } = JSON.parse(readFileSync(process.argv[1], "utf8"));
    for (const { name, layouts } of corpora)
      for (const layout of layouts) console.log(`${name}.${layout}`);
  ' "$upstream/bench/simdjson/workloads.json"
}
case "${1:-}" in
  build)
    mkdir -p "$optout"
    export JSON_AS_DIR="$upstream" AS_SIMD_MODEL_OUT="$models"
    export AS_SIMD_MODEL_WASM_OUT="$optout" AS_SIMD_MODEL_COMPILE_ONLY=1
    export AS_SIMD_CLASSIC=1 AS_SIMD_MODEL_VARIANTS=classic-v8 AS_SIMD_JSON_DIGITS=0
    node --input-type=module -e '
      import { readFileSync } from "node:fs";
      const { corpora } = JSON.parse(readFileSync(process.argv[1], "utf8"));
      for (const { name } of corpora) console.log(name);
    ' "$upstream/bench/simdjson/workloads.json" |
      xargs -n 1 -P "${AS_SIMD_CLASSIC_JOBS:-4}" node corpora/json-as/build-models.mjs
    for wasm in "$optout"/*.wasm; do
      wasm-opt "$wasm" -o "$wasm.optimized" -O4 -tnh -iit -ifwl -s 0 \
        --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int \
        --enable-tail-call --enable-sign-ext --enable-mutable-globals
      mv "$wasm.optimized" "$wasm"
    done
    ;;
  measure)
    results="$root/digit-results"
    mkdir -p "$results"
    for fixture in $(fixtures); do
      model=${fixture%.*}
      input="$upstream/assembly/__benches__/payloads/$fixture.json"
      schema="$models/$model.schema.json"
      baseline="$models/$model-classic-v8.wasm"
      candidate="$optout/$model-classic-v8.wasm"
      node corpora/json-as/models.mjs "$baseline" "$candidate" "$input" \
        --schema="$schema" --validate > "$results/$fixture-forward.jsonl"
      node corpora/json-as/models.mjs "$candidate" "$baseline" "$input" \
        --schema="$schema" --validate > "$results/$fixture-reverse.jsonl"
    done
    ;;
  *) echo "usage: digit-optout.sh build|measure" >&2; exit 2 ;;
esac
