#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."

action=${1:?build, qualify, runner, measure, report, measure-selected or report-selected}
root=${AS_SIMD_ORDERED_CURSOR_DIR:-build/ordered-cursors}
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
  qualify)
    AS_SIMD_TARGET=x64 AS_SIMD_ENGINE=wago AS_SIMD_ORDERED_CURSOR_MAPS=parity \
      node_modules/.bin/asc corpora/applications/index.ts \
      --config none --enable simd -O3 --exportRuntime --transform ./transform -o "$root/selected-wago.wasm"
    node corpora/check.mjs "$root/plain.wasm" "$root/selected-wago.wasm"
    node corpora/stream-order/traps.mjs --large-groups "$root/plain.wasm" "$root/selected-wago.wasm"
    node --input-type=module - "$root/manifest.json" "$root" "$(git rev-parse HEAD)" <<'JS'
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
const [path, root, revision] = process.argv.slice(2);
function bodies(profile) {
  const module = b.readBinary(readFileSync(`${root}/${profile}.wasm`));
  try {
    const result = {};
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        result[name] = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    }
    return result;
  } finally {
    module.dispose();
  }
}
const expected = bodies("wago");
const tested = bodies("forward4-wago");
assert.notEqual(tested.raidParity, expected.raidParity);
expected.raidParity = tested.raidParity;
assert.deepEqual(bodies("selected-wago"), expected);
const manifest = JSON.parse(readFileSync(path, "utf8"));
manifest.selectionCommit = revision;
manifest.sha256["selected-wago"] = createHash("sha256").update(readFileSync(`${root}/selected-wago.wasm`)).digest("hex");
writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
JS
    ;;
  runner)
    sh corpora/json-as/digit-runs/build-wago.sh "$root/runner" corpora/stream-order/wago.go "$revision"
    ;;
  measure|report|measure-selected|report-selected)
    export AS_SIMD_COHORT_ROUND_BYTES=4194304
    engines="v8 jsc wago"
    case "$action" in
      *-selected) engines=wago ;;
    esac
    for phase in 0 1; do
      export AS_SIMD_BUFFER_PHASE="$phase"
      for engine in $engines; do
        export AS_SIMD_COHORT_ALTERNATIVES="forward4-$engine,relative4-$engine,relative8-$engine"
        out="$root/results-$phase/$engine"
        report="$root/$engine-$phase.jsonl"
        case "$action" in
          *-selected)
            export AS_SIMD_COHORT_ALTERNATIVES=selected-wago
            out="$root/selected-$phase"
            report="$root/selected-$phase.jsonl"
            ;;
        esac
        case "$action" in
          measure*) sh corpora/cohort/measure.sh x64 "$root/input.json" "$out" "$engine" "$root/runner/wago" ;;
          report*) node corpora/cohort/report.mjs x64 "$root/input.json" "$out" "$engine" > "$report" ;;
        esac
      done
    done
    ;;
  *) exit 2 ;;
esac
