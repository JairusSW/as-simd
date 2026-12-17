import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [arch, engine, root] = process.argv.slice(2);
function body(profile, name) {
  const module = b.readBinary(readFileSync(join(root, `${profile}.wasm`)));
  try {
    const internal = b.getExportInfo(module.getExport(name)).value;
    return b.emitText(b.getFunctionInfo(module.getFunction(internal)).body);
  } finally {
    module.dispose();
  }
}

for (const name of ["floorDepth", "lowerEnvelope"]) {
  const selected = body("default-disable", name);
  assert.equal(selected, body(arch === "arm64" ? "auto" : "control", name), `${engine}/${name}`);
}
const selectedNative = body("default-enable", "shadowBlend");
assert.equal(selectedNative, body(arch === "arm64" && engine === "wago" ? "native" : "native-control", "shadowBlend"));
