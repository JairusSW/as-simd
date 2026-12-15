import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import binaryen from "assemblyscript/binaryen";

const [selected, four, eight] = process.argv.slice(2);
assert.ok(selected && four && eight, "pass the ARM64 build directories for selected, four and eight");
const expected = new Map([
  ["swapRedBlue", four],
  ["moveAlphaToEnd", eight],
  ["separateStereoBytes", eight],
]);

function bodies(file) {
  const module = binaryen.readBinary(readFileSync(file));
  try {
    return new Map([...expected.keys()].map(name => {
      const func = binaryen.getExportInfo(module.getExport(name)).value;
      return [name, binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(func)).body)];
    }));
  } finally {
    module.dispose();
  }
}

for (const engine of ["v8", "jsc", "wago"]) {
  const actual = bodies(join(selected, engine, "selected.wasm"));
  const measured = new Map([four, eight].map(root => [root, bodies(join(root, engine, "auto.wasm"))]));
  for (const [kernel, root] of expected)
    assert.equal(actual.get(kernel), measured.get(root).get(kernel), `${engine}/${kernel}`);
}
console.log("ARM64 defaults match all measured channel-permutation bodies.");
