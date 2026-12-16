import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, action = "build"] = process.argv.slice(2);
assert.ok(arch === "arm64" || arch === "x64");
assert.ok(action === "build" || action === "verify-profile");
const out = process.env.AS_SIMD_COHORT_DIR ?? "build/end-pipeline/" + arch;
const asc = "node_modules/.bin/asc";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  !key.startsWith("AS_SIMD_") && key !== "WAGO_PLUGINS"));
const run = (command, args, settings = {}) => execFileSync(command, args, { env: { ...env, ...settings }, stdio: "inherit" });
mkdirSync(out, { recursive: true });
const profiles = {};
function compile(name, source, engine, layout) {
  const file = out + "/" + name + ".wasm";
  const settings = engine ? {
    AS_SIMD_ENGINE: engine, AS_SIMD_TARGET: arch,
    ...(layout === undefined ? {} : { AS_SIMD_END_PIPELINE_LAYOUT: layout }),
    ...(arch === "x64" ? { AS_SIMD_GROUPED_STORES: "end4pipe" } : {}),
  } : {};
  run(asc, ["corpora/" + source + "/index.ts", "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
    ...(engine ? ["--transform", "./transform"] : []), "-o", file], settings);
  const bytes = readFileSync(file);
  profiles[name] = createHash("sha256").update(bytes).digest("hex");
  return { file, bytes };
}
function bodies(bytes) {
  const module = b.readBinary(bytes);
  try {
    const functions = {};
    for (let i = 0; i < module.getNumExports(); i++) {
      const { name, kind, value } = b.getExportInfo(module.getExportByIndex(i));
      if (kind === b.ExternalFunction && !name.startsWith("__"))
        functions[name] = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    }
    return functions;
  } finally {
    module.dispose();
  }
}
if (action === "verify-profile") {
  assert.equal(arch, "arm64");
  const files = [out + "/plain.wasm"];
  for (const engine of ["v8", "jsc", "wago"]) {
    const chosen = compile("selected-" + engine, "applications", engine);
    const control = readFileSync(out + "/" + engine + ".wasm");
    const compact = readFileSync(out + "/compact-" + engine + ".wasm");
    const expected = bodies(control);
    if (engine === "v8") expected.pcmMix = bodies(compact).pcmMix;
    assert.deepEqual(bodies(chosen.bytes), expected, engine);
    if (engine !== "v8") assert.deepEqual(chosen.bytes, control, engine);
    files.push(chosen.file);
  }
  run(process.execPath, ["corpora/check.mjs", ...files]);
  run(process.execPath, ["corpora/stream-order/traps.mjs", "--shifted-binary", ...files]);
  process.exit(0);
}
const { file: plain } = compile("plain", "applications");
const { file: hand } = compile("hand", "handwritten");
const checks = [plain, hand];
const code = {};
for (const engine of ["v8", "jsc", "wago"]) {
  const before = compile(engine, "applications", engine, "duplicated");
  const after = compile("compact-" + engine, "applications", engine, "compact");
  const prior = bodies(before.bytes), next = bodies(after.bytes);
  assert.deepEqual(Object.keys(prior), Object.keys(next));
  const changed = Object.keys(prior).filter(name => prior[name] !== next[name]);
  if (arch === "x64" || engine === "wago") assert.ok(changed.length > 0, engine);
  if (changed.length) {
    assert.ok(after.bytes.length < before.bytes.length, engine + " did not shrink");
    checks.push(before.file, after.file);
  }
  code[engine] = { before: before.bytes.length, after: after.bytes.length, changed };
}
run(process.execPath, ["corpora/check.mjs", ...checks]);
run(process.execPath, ["corpora/stream-order/traps.mjs", "--large-groups", ...checks]);
run(process.execPath, ["corpora/stream-order/traps.mjs", "--long-pipeline", ...checks]);
const manifest = {
  arch, asc: execFileSync(asc, ["--version"], { encoding: "utf8" }).trim(),
  commit: execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim(),
  sha256: profiles, code,
};
writeFileSync(out + "/manifest.json", JSON.stringify(manifest, null, 2) + "\n");
console.log(JSON.stringify(code, null, 2));
