import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, engine, dir] = process.argv.slice(2);
const wasm = (profile) => readFileSync(dir + "/" + profile + ".wasm");
function bodies(profile) {
  const module = b.readBinary(wasm(profile));
  try {
    return Object.fromEntries(
      Array.from({ length: module.getNumExports() }, (_, i) => b.getExportInfo(module.getExportByIndex(i)))
        .filter(({ name, kind }) => kind === b.ExternalFunction && !name.startsWith("__"))
        .map(({ name, value }) => [name, b.emitText(b.getFunctionInfo(module.getFunction(value)).body)]),
    );
  } finally {
    module.dispose();
  }
}

const selected = bodies("selected");
const base = arch === "x64" && engine === "wago" ? "control" : "lanes";
const expected = bodies(base);
if (arch === "arm64" && (engine === "v8" || engine === "jsc"))
  expected.integerWatermark = bodies("packed").integerWatermark;
else if (arch === "x64" && engine === "wago")
  expected.floatSampleSummary = bodies("lanes").floatSampleSummary;
else assert.deepEqual(wasm("selected"), wasm(base));
assert.equal(Object.keys(expected).length, 4);
assert.deepEqual(selected, expected);
