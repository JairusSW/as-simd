#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, check, measure, or report}
root=build/end-pipeline
modules="$root/modules"
input=${2:-build/twitter.min.json}
runner=${3:-"$root/wago-build/wago"}
revision=227dfd64ddb3760ae8547eb69a27da38c6cd8676
export AS_SIMD_BUFFER_PHASE=0 AS_SIMD_COHORT_ROUND_BYTES=16777216
export AS_SIMD_COHORT_ALTERNATIVES=${AS_SIMD_COHORT_ALTERNATIVES:-pipeline4,pipeline8,selected} AS_SIMD_COHORT_SWAR=0

case "$action" in
  build)
    mkdir -p "$modules"
    npm run build:transform
    asc=node_modules/.bin/asc
    "$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime -o "$modules/plain.wasm"
    "$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime -o "$modules/hand.wasm"
    export AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago
    for profile in wago pipeline4 pipeline8 selected; do
      if [ "$profile" = selected ]; then
        env -u AS_SIMD_END_PIPELINE "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
          --transform ./transform --exportRuntime -o "$modules/$profile.wasm" -t "$modules/$profile.wat"
        continue
      fi
      width=0
      if [ "$profile" != wago ]; then width=${profile#pipeline}; fi
      AS_SIMD_END_PIPELINE="$width" "$asc" corpora/applications/index.ts --config none --enable simd -O3 \
        --transform ./transform --exportRuntime -o "$modules/$profile.wasm" -t "$modules/$profile.wat"
    done
    node --input-type=module - "$modules" <<'JS'
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const dir = process.argv[2];
const names = ["plain", "hand", "wago", "pipeline4", "pipeline8", "selected"];
const wasm = Object.fromEntries(names.map(name => [name, readFileSync(`${dir}/${name}.wasm`)]));
function bodies(profile) {
  const mod = b.readBinary(wasm[profile]);
  try {
    const bodies = new Map();
    for (let i = 0; i < mod.getNumExports(); ++i) {
      const { name, kind, value } = b.getExportInfo(mod.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        bodies.set(name, b.emitText(b.getFunctionInfo(mod.getFunction(value)).body));
    }
    return bodies;
  } finally {
    mod.dispose();
  }
}
const baseline = bodies("wago");
assert.equal(baseline.size, 24);
const all = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"]);
for (const profile of ["pipeline4", "pipeline8", "selected"]) {
  const expected = profile === "selected" ? new Set(["pcmResidual", "lumaBlend", "raidParity"]) : all;
  const candidate = bodies(profile);
  const changed = [...candidate].filter(([name, body]) => body !== baseline.get(name));
  assert.deepEqual(new Set(changed.map(([name]) => name)), expected, profile);
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  assert.equal((wat.match(/loop \$[^\s]+-end-pipeline\b/g) ?? []).length, expected.size, profile);
}
const command = (bin, ...args) => execFileSync(bin, args, { encoding: "utf8" }).trim();
const sha256 = Object.fromEntries(names.map(name => [name, createHash("sha256").update(wasm[name]).digest("hex")]));
writeFileSync(`${dir}/manifest.json`, JSON.stringify({
  arch: "arm64", commit: command("git", "rev-parse", "HEAD"),
  asc: command("node_modules/.bin/asc", "--version"), sha256,
}, null, 2) + "\n");
JS
    ;;
  check)
    node corpora/check.mjs "$modules/"*.wasm
    bun corpora/check.mjs "$modules/"*.wasm
    node corpora/stream-order/traps.mjs --long-pipeline "$modules/plain.wasm" "$modules/wago.wasm" \
      "$modules/pipeline4.wasm" "$modules/pipeline8.wasm" "$modules/selected.wasm"
    for size in 65536 524288 1048576 2097152; do
      AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$modules" "$input" check "$revision" current-cohort
    done
    ;;
  measure)
    mkdir -p "$root/results"
    for size in 65536 524288 1048576 2097152; do
      for order in forward reverse; do
        node --input-type=module -e 'import { hostSnapshot } from "./corpora/host-snapshot.mjs"; console.log(JSON.stringify(hostSnapshot()))' \
          > "$root/results/wago-$order-$size-host.json"
        AS_SIMD_STREAM_SWEEP_BYTES="$size" "$runner" "$modules" "$input" "$order" "$revision" current-cohort \
          > "$root/results/wago-$order-$size.jsonl"
      done
    done
    ;;
  report)
    AS_SIMD_COHORT_DIR="$modules" node corpora/cohort/report.mjs arm64 "$input" "$root/results" wago 65536 524288 1048576 2097152
    ;;
  *) exit 2 ;;
esac
