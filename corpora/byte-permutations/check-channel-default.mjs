import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import binaryen from "assemblyscript/binaryen";

const [selected, four, eight, serial, shifts] = process.argv.slice(2);
assert.ok(selected && four && eight, "pass the ARM64 build directories for selected, four and eight");
assert.equal(Boolean(serial), Boolean(shifts), "AMD64 also uses four-serial and eight-shifts");
const kernels = ["swapRedBlue", "moveAlphaToEnd", "separateStereoBytes"];

function bodies(file) {
  const module = binaryen.readBinary(readFileSync(file));
  try {
    return new Map(kernels.map(name => {
      const func = binaryen.getExportInfo(module.getExport(name)).value;
      return [name, binaryen.emitText(binaryen.getFunctionInfo(module.getFunction(func)).body)];
    }));
  } finally {
    module.dispose();
  }
}

for (const engine of ["v8", "jsc", "wago"]) {
  const matches = serial ? [
    [serial, "auto"],
    [engine === "v8" ? eight : engine === "jsc" ? shifts : serial, "auto"],
    [four, engine === "wago" ? "auto" : "control"],
  ] : [[four, "auto"], [eight, "auto"], [eight, "auto"]];
  const actual = bodies(join(selected, engine, "selected.wasm"));
  for (const [i, kernel] of kernels.entries()) {
    const [root, profile] = matches[i];
    assert.equal(actual.get(kernel), bodies(join(root, engine, profile + ".wasm")).get(kernel), `${engine}/${kernel}`);
  }
}
console.log(`${serial ? "AMD64" : "ARM64"} defaults match the selected channel-permutation bodies.`);
