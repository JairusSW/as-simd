import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const fixture = "corpora/blake3/columns/arx.ts";
const out = "build/arx-structural";
mkdirSync(out, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));

function compile(source, name, env = {}, options = ["--enable", "simd"]) {
  execFileSync("node_modules/.bin/asc", [
    source, "--config", "none", "-O3", ...options, "--transform", "./transform",
    "-o", `${out}/${name}.wasm`, "-t", `${out}/${name}.wat`,
  ], { env: { ...clean, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "jsc", ...env } });
  return readFileSync(`${out}/${name}.wat`, "utf8");
}

function assertScalar(source, label, options) {
  assert.doesNotMatch(compile(source, label, {}, options), /i32x4\.add/, label);
  const first = readFileSync(`${out}/${label}.wasm`);
  compile(source, label + "-off", { AS_SIMD_BLAKE_COLUMNS: "0" }, options);
  assert.deepEqual(first, readFileSync(`${out}/${label}-off.wasm`), label);
}

compile(fixture, "plain", { AS_SIMD_BLAKE_COLUMNS: "0" });
const wat = compile(fixture, "default");
assert.match(wat, /i32x4\.add/);
assert.match(wat, /i8x16\.shuffle/);
assertScalar(fixture, "shared", ["--enable", "simd", "--enable", "threads", "--sharedMemory", "--maximumMemory", "8"]);
assertScalar(fixture, "portable", []);
const text = readFileSync(fixture, "utf8");
for (const [name, changed] of [
  ["dependent", text.replace("s0 += s4 + word0", "s0 += s5 + word0")],
  ["not-a-rotate", text.replace("return rotr<u32>(word, 9)", "return word + 9")],
  ["different-store", text.replace("store<u32>(a, s2 ^ s10, 8)", "store<u32>(a, s2 ^ s10, 9)")],
]) {
  assert.notEqual(text, changed);
  const path = `${out}/${name}.ts`;
  writeFileSync(path, changed);
  assertScalar(path, name);
}

execFileSync(process.execPath, ["corpora/blake3/columns/check.mjs", out, "plain", "default", "shared", "portable"],
  { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/blake3/columns/check-relocated-batch.mjs"],
  { stdio: "inherit" });
execFileSync(process.execPath, ["corpora/blake3/columns/check-relocated-batch-runtime.mjs"],
  { stdio: "inherit" });
