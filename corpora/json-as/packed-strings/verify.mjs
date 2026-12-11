import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [arch, engine, mode] = process.argv.slice(2);
assert.ok(["arm64", "x64"].includes(arch));
assert.ok(["v8", "jsc", "wago"].includes(engine));
assert.ok(["gp", "simd", "both"].includes(mode));
const dir = "build/json-packed-strings";
const files = dir + "/" + arch + "/" + engine;
const out = files + "/raw-auto-" + mode + ".wasm";
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
execFileSync("node_modules/.bin/asc", [
  dir + "/models/raw.ts", "--config", "none", "--enable", "simd", "-O3", "--exportRuntime",
  "--transform", "./" + dir + "/upstream/transform", "--transform", "./transform", "-o", out,
], { stdio: "inherit", env: {
  ...env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
  AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine, AS_SIMD_PACKED_JSON_STRINGS: mode,
} });

function body(file) {
  const module = b.readBinary(readFileSync(file));
  try {
    const target = b.getExportInfo(module.getExport("emit")).value;
    const { params, results, vars, body } = b.getFunctionInfo(module.getFunction(target));
    return { params, results, vars, body: b.emitText(body) };
  } finally {
    module.dispose();
  }
}

const auto = body(out);
assert.notEqual(auto.body, body(files + "/raw-control.wasm").body);
assert.deepEqual(auto, body(files + "/raw-" + mode + ".wasm"));
execFileSync(process.execPath, [
  "corpora/json-as/packed-strings/check.mjs", files + "/raw-plain.wasm", out,
], { stdio: "inherit" });
