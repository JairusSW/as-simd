import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir] = process.argv.slice(2);
const modules = Object.fromEntries(["default", "auto", "direct"].map(profile => [
  profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`)),
]));
function body(module, kernel) {
  const { value } = b.getExportInfo(module.getExport(kernel));
  const fn = b.getFunctionInfo(module.getFunction(value));
  return [fn.params, fn.results, fn.vars, b.emitText(fn.body)];
}
for (const kernel of ["openByte", "closePixelChannel", "openHeight", "closeDepth"]) {
  const expected = kernel.startsWith("close") ? modules.auto : modules.direct;
  assert.deepEqual(body(modules.default, kernel), body(expected, kernel), kernel);
}
for (const module of Object.values(modules)) module.dispose();
