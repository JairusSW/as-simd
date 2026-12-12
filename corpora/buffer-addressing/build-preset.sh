#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
out=build/buffer-addressing/preset
mode=${1:-addressing}
if [ "$mode" = pairs ]; then out=build/buffer-addressing-pairs/preset; fi
asc=node_modules/.bin/asc
mkdir -p "$out"
unset AS_SIMD_GROUPED_STORES AS_SIMD_END_INDEX
export AS_SIMD_TARGET=arm64 AS_SIMD_ENGINE=wago
"$asc" corpora/applications/index.ts --config none --enable simd -O3 --exportRuntime \
  -o "$out/plain.wasm"
"$asc" corpora/handwritten/index.ts --config none --enable simd -O3 --exportRuntime \
  -o "$out/hand.wasm"
if [ "$mode" = pairs ]; then export AS_SIMD_END_PAIRS=0; else export AS_SIMD_END_INDEX=0; fi
"$asc" corpora/applications/index.ts --config none --enable simd -O3 \
  --exportRuntime --transform ./transform -o "$out/control.wasm" -t "$out/control.wat"
unset AS_SIMD_END_PAIRS AS_SIMD_END_INDEX
"$asc" corpora/applications/index.ts --config none --enable simd -O3 \
  --exportRuntime --transform ./transform -o "$out/auto.wasm" -t "$out/auto.wat"
node --input-type=module - "$out" "$mode" <<'JS'
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [dir, mode] = process.argv.slice(2);
function functions(profile) {
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const bodies = new Map([...wat.matchAll(/^ \(func (\$\S+)[^\n]*\n[\s\S]*?^ \)/gm)]
    .map(([body, label]) => [label, body]));
  return new Map([...wat.matchAll(/^ \(export "([^"]+)" \(func (\$[^)]+)\)\)/gm)]
    .filter(([, name]) => !name.startsWith("__"))
    .map(([, name, label]) => {
      assert.ok(bodies.has(label), name);
      return [name, bodies.get(label)];
    }));
}

const before = functions("control");
const after = functions("auto");
assert.equal(before.size, 24);
assert.deepEqual([...before.keys()], [...after.keys()]);
const changed = [...before.keys()].filter(name => after.get(name) !== before.get(name)).sort();
const expected = ["bitmapDifference", "lumaBlend", "pcmMix", "pcmResidual"];
if (mode !== "pairs") expected.push("raidParity");
const label = mode === "pairs" ? "end-pairs" : "end-index";
assert.deepEqual(changed, expected);
assert.ok(changed.every(name => new RegExp(`loop \\$[^ ]+-as-simd-${label}\\n`).test(after.get(name))));
console.log(`Only the ${expected.length} eligible SIMD buffer loops changed.`);
JS
node corpora/check.mjs "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm"
node corpora/stream-order/traps.mjs --large-groups "$out/plain.wasm" "$out/control.wasm" "$out/auto.wasm"
