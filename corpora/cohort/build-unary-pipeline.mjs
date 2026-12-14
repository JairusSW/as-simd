import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const out = process.env.AS_SIMD_COHORT_DIR ?? "build/unary-pipeline/arm64";
const [suite = "sweep"] = process.argv.slice(2);
assert.ok(["sweep", "selected", "peeled", "peeled-large"].includes(suite));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
const run = (command, args, settings = {}) => execFileSync(command, args, {
  env: { ...env, ...settings }, stdio: "inherit",
});
run(process.execPath, ["corpora/cohort/build.mjs", "arm64"], { AS_SIMD_COHORT_DIR: out });
const manifestPath = `${out}/manifest.json`;
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const expected = new Set(["pcmMagnitude", "lumaBrightness", "thresholdImage", "vectorGain", "vectorBias", "complexConjugate"]);
const schedules = ["end4", "pipe4", "pipe8"];

function bodies(bytes) {
  const wasm = b.readBinary(bytes);
  try {
    const result = new Map();
    for (let i = 0; i < wasm.getNumExports(); ++i) {
      const { name, kind, value } = b.getExportInfo(wasm.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        result.set(name, b.emitText(b.getFunctionInfo(wasm.getFunction(value)).body));
    }
    return result;
  } finally {
    wasm.dispose();
  }
}

function variant(engine, schedule, name = `${schedule}-${engine}`, extra = {}) {
  const file = `${out}/${name}.wasm`;
  run("node_modules/.bin/asc", ["corpora/applications/index.ts", "--config", "none", "--enable", "simd",
    "-O3", "--exportRuntime", "--transform", "./transform", "-o", file], {
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: engine, AS_SIMD_UNARY_STREAM_SCHEDULE: schedule, ...extra,
  });
  manifest.sha256[name] = createHash("sha256").update(readFileSync(file)).digest("hex");
  return file;
}

function verify(control, candidates) {
  const before = bodies(readFileSync(control));
  for (const file of candidates) {
    const after = bodies(readFileSync(file));
    assert.deepEqual(new Set(after.keys()), new Set(before.keys()));
    assert.deepEqual(new Set([...after].filter(([kernel, body]) => before.get(kernel) !== body)
      .map(([kernel]) => kernel)), expected, file);
  }
  run(process.execPath, ["corpora/check.mjs", `${out}/plain.wasm`, ...candidates]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", `${out}/plain.wasm`, ...candidates]);
}

const wagoControl = variant("wago", "0", "unary-control-wago");
if (suite === "peeled") {
  verify(`${out}/wago.wasm`, [variant("wago", "pipe4", "peel-wago", { AS_SIMD_UNARY_STREAM_ALIGN: "1" })]);
} else if (suite === "peeled-large") {
  const candidate = variant("wago", "pipe4", "peel-large-wago", { AS_SIMD_UNARY_STREAM_ALIGN: "large" });
  verify(`${out}/wago.wasm`, [candidate]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--peeled-interior", `${out}/plain.wasm`, candidate]);
} else if (suite === "selected") {
  variant("wago", "pipe4");
  assert.equal(manifest.sha256.wago, manifest.sha256["pipe4-wago"]);
  verify(wagoControl, [`${out}/wago.wasm`]);
} else {
  for (const engine of ["v8", "jsc", "wago"])
    verify(engine === "wago" ? wagoControl : `${out}/${engine}.wasm`,
      schedules.map(schedule => variant(engine, schedule)));
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + "\n");
