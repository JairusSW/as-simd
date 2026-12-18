import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const baseline = "daefa8a7d6cd217702b91d79791edf248d2567c7";
const upstream = "05a114f0f7223ee59513ea6c56a856933496fa58";
const dir = "build/clean-copy-runs";
const json = dir + "/json";
const prior = dir + "/prior";
const stable = dir + "/comparison";
const models = ["canada", "citm_catalog", "twitter"];
const compiler = resolve("node_modules/.bin/asc");
const profile = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
mkdirSync(prior, { recursive: true });

execFileSync(process.execPath, ["corpora/json-as/packed-strings/build.mjs", "arm64"], {
  stdio: "inherit",
  env: {
    ...profile, AS_SIMD_MODEL_PREPARE_ONLY: "1", JSON_PACKED_ROOT: json,
    JSON_PACKED_REVISION: upstream, JSON_PACKED_CLASSIC: "1", JSON_PACKED_MODELS: models.join(" "),
  },
});
const archive = execFileSync("git", ["archive", baseline, "assembly", "transform/lib", "transform/package.json"], {
  maxBuffer: 16 * 1024 * 1024,
});
execFileSync("tar", ["-xf", "-", "-C", prior], { input: archive });
writeFileSync(json + "/models/range.ts", `
import { serializeStringRangeReservedAt_SIMD } from "../upstream/assembly/serialize/simd/string";
import { JSON } from "../upstream/assembly/index";
export { serializeStringRangeReservedAt_SIMD as emit };
export function stringify(text: string): string { return JSON.stringify<string>(text); }
`);

function build(entry, output, arch, engine, mode, transform, extra = [], overrides = {}) {
  execFileSync(compiler, [
    json + "/models/" + entry + ".ts", "--config", "none", "-O3", "--exportRuntime", ...extra,
    "--transform", resolve(json, "upstream/transform"), ...(transform ? ["--transform", resolve(transform)] : []),
    "-o", dir + "/" + output + ".wasm",
  ], {
    stdio: "inherit",
    env: {
      ...profile, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
      AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(mode ? { AS_SIMD_JSON_STRING_WORDS: mode } : {}),
      ...overrides,
    },
  });
  return createHash("sha256").update(readFileSync(dir + "/" + output + ".wasm")).digest("hex");
}

const builds = [];
for (const engine of ["v8", "jsc", "wago"]) {
  builds.push(["range", "arm64", engine, "", []], ["range", "x64", engine, "escape-tiered", []]);
}
for (const entry of models) builds.push([
  entry, "arm64", "v8", "", ["--enable", "bulk-memory", "--noAssert", "--uncheckedBehavior", "always"],
]);
const rows = [];
const checked = [];
const priorHashes = new Map();
build("range", "range-native", "arm64", "v8", "", undefined, ["--enable", "simd"]);
for (const phase of ["prior", "current"]) {
  // Both transforms must resolve their polyfill imports through the same
  // path. Different import paths can change the Wasm function ordering.
  const transform = stable + "/transform";
  const implementation = phase === "prior" ? prior + "/transform" : "transform";
  rmSync(transform, { recursive: true, force: true });
  mkdirSync(transform, { recursive: true });
  cpSync(implementation + "/lib", transform + "/lib", { recursive: true });
  cpSync(implementation + "/package.json", transform + "/package.json");
  cpSync(phase === "prior" ? prior + "/assembly" : "assembly", stable + "/assembly", { recursive: true });
  for (const [entry, arch, engine, mode, extra] of builds) {
    const stem = [entry, arch, engine, mode || "default"].join("-");
    const output = phase === "prior" ? stem + "-prior" : stem;
    const hash = build(entry, output, arch, engine, mode, transform, extra);
    if (phase === "prior") {
      priorHashes.set(stem, hash);
      continue;
    }
    assert.equal(hash, priorHashes.get(stem), stem);
    const path = dir + "/" + output + ".wasm";
    execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
    rows.push({ entry, arch, engine, mode: mode || "default", sha256: hash });
    if (entry === "range") checked.push(path);
  }
}
const windows = [];
for (const engine of ["v8", "jsc", "wago"]) {
  const name = "range-x64-" + engine + "-bulk-memory";
  const features = ["--enable", "bulk-memory"];
  const sha256 = build("range", name, "x64", engine, "", "transform", features);
  const control = build("range", name + "-control", "x64", engine, "", "transform", features,
    { AS_SIMD_WORD_COPY_BULK: "0" });
  if (engine === "wago") assert.equal(sha256, control);
  else assert.notEqual(sha256, control);
  const path = dir + "/" + name + ".wasm";
  execFileSync("wasm-tools", ["validate", "--features", "all,-simd,-relaxed-simd", path]);
  windows.push({ engine, sha256, control });
  checked.push(path);
}
execFileSync(process.execPath, [
  "corpora/json-as/packed-strings/check.mjs", "--range", "--resume", "--managed-only", dir + "/range-native.wasm", ...checked,
], { stdio: "inherit" });
for (const name of ["range-arm64-v8-default", "range-x64-wago-escape-tiered"]) {
  execFileSync(process.execPath, ["corpora/json-as/packed-strings/check.mjs", "--range", "--resume",
    dir + "/" + name + "-prior.wasm", dir + "/" + name + ".wasm"], { stdio: "inherit" });
}
writeFileSync(dir + "/json-wasm-identity.json", JSON.stringify({
  baseline, upstream, assemblyscript: execFileSync(compiler, ["--version"], { encoding: "utf8" }).trim(), rows, windows,
}, null, 2) + "\n");
console.log(`Matched the prior serializer Wasm for all ${rows.length} builds.`);
