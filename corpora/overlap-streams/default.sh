#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
action=${1:?build, measure, or report}
root=build/overlap-streams
fixture="$root/arm64/default"
cohort="$root/cohort-arm64/control"
runner="$fixture/runner/wago"
unset AS_SIMD_FORWARD_OVERLAP
case "$action" in
  build)
    sh corpora/overlap-streams/run.sh build arm64 default
    for arch in arm64 x64; do
      out="$root/cohort-$arch"
      AS_SIMD_GROUPED_FORWARD_OVERLAP=0 AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR="$out/control" node corpora/cohort/build.mjs "$arch"
      (
        unset AS_SIMD_GROUPED_FORWARD_OVERLAP
        AS_SIMD_COHORT_SWAR=1 AS_SIMD_COHORT_DIR="$out/selected" node corpora/cohort/build.mjs "$arch"
      )
      for profile in plain hand v8 jsc wago polyfill swar-v8 swar-jsc swar-wago; do
        case "$arch/$profile" in arm64/wago) continue ;; esac
        cmp "$out/control/$profile.wasm" "$out/selected/$profile.wasm"
      done
    done
    if cmp -s "$cohort/wago.wasm" "$root/cohort-arm64/selected/wago.wasm"; then
      echo 'The selected ARM64 Wago cohort did not change' >&2
      exit 1
    fi
    node corpora/stream-order/traps.mjs --long-pipeline "$cohort/plain.wasm" \
      "$cohort/wago.wasm" "$root/cohort-arm64/selected/wago.wasm"
    cp "$root/cohort-arm64/selected/wago.wasm" "$cohort/overlap.wasm"
    node --input-type=module - "$cohort" "$root/cohort-arm64/selected" <<'JS'
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
const dirs = process.argv.slice(2);
const bodies = dirs.map(dir => {
  const m = b.readBinary(readFileSync(dir + "/wago.wasm"));
  try {
    return new Map(Array.from({ length: m.getNumExports() }, (_, i) => b.getExportInfo(m.getExportByIndex(i)))
      .filter(({ kind }) => kind === b.ExternalFunction)
      .map(({ name, value }) => [name, b.emitText(b.getFunctionInfo(m.getFunction(value)).body)]));
  } finally {
    m.dispose();
  }
});
assert.deepEqual([...bodies[0].keys()], [...bodies[1].keys()]);
const changed = [...bodies[0]].filter(([name, body]) => body !== bodies[1].get(name)).map(([name]) => name);
assert.deepEqual(changed.sort(), ["bitmapDifference", "lumaBlend", "pcmResidual", "raidParity"]);
const [control, selected] = dirs.map(dir => dir + "/manifest.json");
const files = [control, selected].map(file => JSON.parse(readFileSync(file, "utf8")));
files[0].sha256.overlap = files[1].sha256.wago;
writeFileSync(control, JSON.stringify(files[0], null, 2) + "\n");
JS
    AS_SIMD_FORWARD_OVERLAP=256 AS_SIMD_BUFFER_PHASE=1 "$runner" "$fixture/wago" "$fixture/input.bin" \
      check 227dfd64ddb3760ae8547eb69a27da38c6cd8676 overlap-streams
    ;;
  measure|report)
    export AS_SIMD_COHORT_DIR="$cohort" AS_SIMD_COHORT_ALTERNATIVES=overlap
    export AS_SIMD_COHORT_ROUND_BYTES=8388608 AS_SIMD_COHORT_SWAR=0
    for phase in 0 1; do
      if [ "$action" = measure ]; then
        AS_SIMD_FORWARD_OVERLAP=256 AS_SIMD_PAIRED_PHASE="$phase" AS_SIMD_PAIRED_RESULTS="$fixture/overlap-$phase" \
          sh corpora/overlap-streams/run.sh measure arm64 default
        AS_SIMD_BUFFER_PHASE="$phase" sh corpora/cohort/measure.sh arm64 "$fixture/input.bin" "$cohort/phase-$phase" wago "$runner"
      else
        node corpora/overlap-streams/report.mjs "$fixture/overlap-$phase" "$fixture" "$phase" 256 wago
        AS_SIMD_BUFFER_PHASE="$phase" node corpora/cohort/report.mjs arm64 "$fixture/input.bin" "$cohort/phase-$phase" wago
      fi
    done
    ;;
  *) exit 2 ;;
esac
