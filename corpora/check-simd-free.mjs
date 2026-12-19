import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const withoutSimd = binaryen.Features.All &
  ~(binaryen.Features.SIMD128 | binaryen.Features.RelaxedSIMD);
const paths = process.argv.slice(2);
assert.ok(paths.length > 0, "expected at least one Wasm module");

for (const path of paths) {
  const module = binaryen.readBinary(readFileSync(path));
  try {
    module.setFeatures(withoutSimd);
    assert.equal(module.validate(), 1, `${path} requires SIMD`);
  } finally {
    module.dispose();
  }
}
