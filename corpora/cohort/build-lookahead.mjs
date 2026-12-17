import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const out = process.env.AS_SIMD_COHORT_DIR ?? "build/lookahead/x64";
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const run = (command, args, settings = {}) => execFileSync(command, args, {
  env: { ...clean, ...settings }, stdio: "inherit",
});
run(process.execPath, ["corpora/cohort/build.mjs", "x64"], { AS_SIMD_COHORT_DIR: out });
const path = `${out}/manifest.json`;
const manifest = JSON.parse(readFileSync(path, "utf8"));
const maps = new Set(["pcmMix", "pcmResidual", "lumaBlend", "bitmapDifference", "raidParity"]);
const alternatives = [];
manifest.changed = {};

function exportedBodies(wasm) {
  const module = b.readBinary(wasm);
  try {
    const bodies = new Map();
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        bodies.set(name, b.emitText(b.getFunctionInfo(module.getFunction(value)).body));
    }
    return bodies;
  } finally {
    module.dispose();
  }
}

for (const engine of ["v8", "jsc", "wago"]) {
  const before = exportedBodies(readFileSync(`${out}/${engine}.wasm`));
  assert.equal(before.size, 24);
  for (const mode of ["late2", "late4", "all4"]) {
    const profile = mode + "-" + engine;
    const file = `${out}/${profile}.wasm`;
    run("node_modules/.bin/asc", ["corpora/applications/index.ts", "--config", "none", "--enable", "simd",
      "-O3", "--exportRuntime", "--transform", "./transform", "-o", file], {
      AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: engine, AS_SIMD_STREAM_LOOKAHEAD: mode,
    });
    const wasm = readFileSync(file);
    const after = exportedBodies(wasm);
    assert.deepEqual([...after.keys()], [...before.keys()]);
    const changed = new Set([...after].filter(([name, body]) => before.get(name) !== body).map(([name]) => name));
    assert.deepEqual(changed, maps, profile);
    manifest.changed[profile] = [...changed];
    manifest.sha256[profile] = createHash("sha256").update(wasm).digest("hex");
    alternatives.push(file);
  }
}
const files = [`${out}/plain.wasm`, ...alternatives];
run(process.execPath, ["corpora/check.mjs", ...files]);
for (const suite of ["--large-groups", "--long-pipeline"]) {
  run(process.execPath, ["corpora/stream-order/traps.mjs", suite, "--kernels=" + [...maps].join(","), ...files]);
}
writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
