import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, engine] = process.argv.slice(2);
const modules = Object.fromEntries(["selected", "auto", "control"].map(profile =>
  [profile, b.readBinary(readFileSync(`${dir}/${profile}.wasm`))]));

function body(profile, name) {
  const module = modules[profile];
  const { value } = b.getExportInfo(module.getExport(name));
  const { body, vars } = b.getFunctionInfo(module.getFunction(value));
  return { instructions: b.emitText(body), vars };
}

for (const kernel of ["dryWetMix", "sensorBias", "conservativeDepth"]) {
  const measured = engine === "jsc" && kernel !== "conservativeDepth" ? "control" : "auto";
  assert.deepEqual(body("selected", kernel), body(measured, kernel), `${engine}: ${kernel}`);
}
for (const module of Object.values(modules)) module.dispose();
