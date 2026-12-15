import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(paths.length >= 3);
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.memory.grow(1) * 65536 + 1;
  const view = new DataView(api.memory.buffer);
  // Each call checks eight distinct code units, then advances one unit
  // so that each possible unit passes through all eight lane positions.
  for (let base = 0; base < 65536; ++base) {
    let structural = 0;
    let nonClosing = 0;
    for (let lane = 0; lane < 8; ++lane) {
      const unit = (base + lane) & 65535;
      view.setUint16(start + 2 * lane, unit, true);
      structural += Number(unit === 34 || unit === 91 || unit === 93 || unit === 123 || unit === 125);
      nonClosing += Number(unit !== 93 && unit !== 125);
    }
    assert.equal(api.structural(start, 1), structural, path);
    assert.equal(api.nonClosing(start, 1), nonClosing, path);
  }
  assert.equal(api.structural(view.byteLength, 0), 0, path);
  assert.throws(() => api.structural(view.byteLength - 15, 1), WebAssembly.RuntimeError, path);
}
for (const control of paths.filter(path => path.endsWith("-0.wasm"))) {
  const compareCount = path => Array.from(readFileSync(path, "utf8").matchAll(/\bi16x8\.(?:eq|ne)\b/g)).length;
  const baseline = compareCount(control.replace(/\.wasm$/, ".wat"));
  const optimized = compareCount(control.replace(/-0\.wasm$/, "-1.wat"));
  assert.ok(optimized < baseline, `${control} emitted ${optimized} comparisons after folding ${baseline}`);
}
console.log("Structural scanners matched every UTF-16 unit and lane, including memory boundaries.");
