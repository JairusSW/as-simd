import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [dir] = process.argv.slice(2);
function functionBody(profile, name) {
  const module = b.readBinary(readFileSync(join(dir, profile + ".wasm")));
  try {
    const exported = b.getExportInfo(module.getExport(name));
    const { params, results, vars, body } = b.getFunctionInfo(module.getFunction(exported.value));
    return { params, results, vars, instructions: b.emitText(body) };
  } finally {
    module.dispose();
  }
}

assert.deepEqual(functionBody("default", "summarizeJson"), functionBody("batch", "summarizeJson"));
assert.deepEqual(functionBody("default", "summarizeCsv"), functionBody("pack-shared", "summarizeCsv"));
console.log("Ryzen JavaScriptCore defaults reproduce the measured JSON and CSV function bodies.");
