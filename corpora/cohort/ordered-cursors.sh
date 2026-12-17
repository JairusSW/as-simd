#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

action=${1:?build, runner, measure or report}
root=build/ordered-cursors
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_COHORT_DIR="$root" AS_SIMD_COHORT_SWAR=0
case "$action" in
  build)
    input=${2:?Twitter JSON input}
    node corpora/cohort/build.mjs x64
    cp "$input" "$root/input.json"
    for engine in v8 jsc wago; do
      set -- "$root/plain.wasm" "$root/$engine.wasm"
      for mode in forward4 relative4 relative8; do
        file="$root/$mode-$engine.wasm"
        AS_SIMD_TARGET=x64 AS_SIMD_ENGINE="$engine" AS_SIMD_ORDERED_CURSOR_MAPS="$mode" \
          node_modules/.bin/asc corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
          --transform ./transform -o "$file"
        set -- "$@" "$file"
      done
      node corpora/check.mjs "$@"
      node corpora/stream-order/traps.mjs --large-groups "$@"
    done
    node --input-type=module - "$root/manifest.json" "$root/forward4-"*.wasm "$root/relative4-"*.wasm "$root/relative8-"*.wasm <<'JS'
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { basename } from "node:path";
const [path, ...modules] = process.argv.slice(2);
const manifest = JSON.parse(readFileSync(path, "utf8"));
for (const module of modules) {
  manifest.sha256[basename(module, ".wasm")] = createHash("sha256").update(readFileSync(module)).digest("hex");
}
writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
JS
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report)
    export AS_SIMD_COHORT_ROUND_BYTES=4194304
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      for engine in v8 jsc wago; do
        export AS_SIMD_COHORT_ALTERNATIVES="forward4-$engine,relative4-$engine,relative8-$engine"
        out="$root/results-$phase/$engine"
        if [ "$action" = measure ]; then
          sh corpora/cohort/measure.sh x64 "$root/input.json" "$out" "$engine" "$root/runner/wago"
        else
          node corpora/cohort/report.mjs x64 "$root/input.json" "$out" "$engine" > "$root/$engine-$phase.jsonl"
        fi
      done
    done
    ;;
  *) exit 2 ;;
esac
