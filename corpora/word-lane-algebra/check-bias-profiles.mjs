import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const directory = process.argv[2];
const bytes = ["raiseBlackLevel", "lowerBlackLevel"];
const halfwords = ["removePcmBias", "restorePcmBias"];
function bodies(profile) {
  // The names in the text identify scratch globals across module layouts.
  const module = b.parseText(readFileSync(`${directory}/${profile}.wat`, "utf8"));
  try {
    return Object.fromEntries([...bytes, ...halfwords].map(name => {
      const exported = b.getExportInfo(module.getExport(name));
      return [name, b.emitText(b.getFunctionInfo(module.getFunction(exported.value)).body)];
    }));
  } finally {
    module.dispose();
  }
}
const prior = bodies("prior-default");
const current = bodies("default");
const measured = bodies("auto");
for (const name of bytes) assert.equal(current[name], prior[name], name);
for (const name of halfwords) assert.equal(current[name], measured[name], name);
console.log("JavaScriptCore keeps the original byte kernels and emits the measured halfword kernels.");
