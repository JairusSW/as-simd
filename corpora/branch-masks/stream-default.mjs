import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import b from "assemblyscript/binaryen";

const [arch, engine, root, fixture = "stream"] = process.argv.slice(2);
function body(profile, name) {
  const module = b.readBinary(readFileSync(join(root, `${profile}.wasm`)));
  try {
    const internal = b.getExportInfo(module.getExport(name)).value;
    const globals = new Map();
    return b.emitText(b.getFunctionInfo(module.getFunction(internal)).body).replace(/\$(global\$\d+)/g, (_, global) => {
      if (!globals.has(global)) {
        const info = b.getGlobalInfo(module.getGlobal(global));
        globals.set(global, `$global:${globals.size}:${info.type}:${info.mutable}:${b.emitText(info.init)}`);
      }
      return globals.get(global);
    });
  } finally {
    module.dispose();
  }
}

if (fixture === "stream") {
  for (const name of ["floorDepth", "lowerEnvelope"]) {
    const selected = body("default-disable", name);
    const measured = arch === "arm64" || engine !== "jsc" || name === "lowerEnvelope";
    assert.equal(selected, body(measured ? "auto" : "control", name), `${engine}/${name}`);
  }
  const blend = arch === "x64" && engine === "v8" ? "auto" : "control";
  assert.equal(body("default-disable", "shadowBlend"), body(blend, "shadowBlend"), `${engine}/shadowBlend`);
  if (arch === "x64" && engine === "jsc") {
    assert.equal(body("default-disable", "changedCounters"), body("control", "changedCounters"), `${engine}/changedCounters`);
  }
} else {
  for (const name of ["brightening", "increasedCounters", "positivePcm", "signedDelta"]) {
    const measured = arch !== "x64" || engine !== "jsc" || name === "brightening" || name === "positivePcm";
    assert.equal(body("default-disable", name), body(measured ? "auto" : "baseline-disable", name), `${engine}/${name}`);
  }
}
const useNative = engine === "wago" && (fixture === "stream" || arch === "arm64");
const nativeSchedule = useNative ? "native" : "native-control";
const nativeKernels = fixture === "delta" ? ["brightening", "increasedCounters", "positivePcm", "signedDelta"] :
  ["shadowBlend"];
for (const name of nativeKernels)
  assert.equal(body("default-enable", name), body(nativeSchedule, name), `${engine}/${name}`);
