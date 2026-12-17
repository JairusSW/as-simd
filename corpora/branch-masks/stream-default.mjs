import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [arch, engine, root, fixture = "stream"] = process.argv.slice(2);
function body(profile, name) {
  const module = b.readBinary(readFileSync(join(root, `${profile}.wasm`)));
  try {
    const internal = b.getExportInfo(module.getExport(name)).value;
    return b.emitText(b.getFunctionInfo(module.getFunction(internal)).body);
  } finally {
    module.dispose();
  }
}

if (fixture === "stream") {
  for (const name of ["floorDepth", "lowerEnvelope"]) {
    const selected = body("default-disable", name);
    assert.equal(selected, body(arch === "arm64" ? "auto" : "control", name), `${engine}/${name}`);
  }
  for (const name of ["shadowBlend", "changedCounters"]) {
    assert.equal(body("default-disable", name), body("control", name), `${engine}/${name}`);
  }
}
const useNative = engine === "wago" && (fixture === "stream" || arch === "arm64");
const nativeSchedule = useNative ? "native" : "native-control";
const nativeKernels = fixture === "delta" ? ["brightening", "increasedCounters", "positivePcm", "signedDelta"] :
  ["shadowBlend"];
for (const name of nativeKernels)
  assert.equal(body("default-enable", name), body(nativeSchedule, name), `${engine}/${name}`);
