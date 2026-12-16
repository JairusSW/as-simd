import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, engine, dir] = process.argv.slice(2);
const modules = Object.fromEntries(["default", "packed-roll", "shipping"].map(profile => [
  profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`)),
]));

function body(module, kernel) {
  const { value } = b.getExportInfo(module.getExport(kernel));
  const fn = b.getFunctionInfo(module.getFunction(value));
  return [fn.params, fn.results, fn.vars, b.emitText(fn.body)];
}

for (const kernel of ["openByteMask", "closeChannelMask", "openHeightMask", "darkNeighborhoodMask"]) {
  const packed = engine === "wago" || kernel !== "darkNeighborhoodMask";
  const expected = packed ? modules["packed-roll"] : modules.default;
  assert.deepEqual(body(modules.shipping, kernel), body(expected, kernel), `${arch}/${engine}/${kernel}`);
}
for (const module of Object.values(modules)) module.dispose();
