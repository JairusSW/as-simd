import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import binaryen from "assemblyscript/binaryen";

const out = resolve(process.env.AS_SIMD_SPACE_EXIT_CHECK_DIR ?? "build/json-space-exit/check");
const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = process.env.AS_SIMD_JSON_SPACE_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
mkdirSync(out, { recursive: true });
const sources = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"],
  { encoding: "utf8" }).trim().split("\n").filter(name => !name.startsWith("__"));
const archive = execFileSync("git", ["-C", checkout, "archive", revision,
  ...sources.map(name => "assembly/" + name), "lib", "transform", "package.json"], { maxBuffer: 16 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", out], { input: archive });
try {
  symlinkSync(checkout + "/node_modules", out + "/node_modules");
} catch (error) {
  if (error.code !== "EEXIST") throw error;
}

const cursor = out + "/assembly/deserialize/cursor.ts";
const fixture = readFileSync(new URL("./entry.ts", import.meta.url), "utf8");
writeFileSync(cursor, readFileSync(cursor, "utf8") + "\n" + fixture);
writeFileSync(out + "/entry.ts", 'export { wide, afterNewline, residual, raw } from "./assembly/deserialize/cursor";\n');
const variants = [];
for (const mode of ["ungrouped", "0", "mask", "word", "auto"]) {
  const path = out + "/" + mode + ".wasm";
  execFileSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", path], {
    stdio: "inherit",
    env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
      AS_SIMD_JSON_SPACE_EXIT: mode === "auto" ? "mask" : mode === "ungrouped" ? "0" : mode,
      AS_SIMD_COMPARE_SCANS: mode === "ungrouped" ? "0" : "simd",
      AS_SIMD_FIRST_LANE_WORDS: mode === "auto" ? "branch" : "0",
      AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8" },
  });
  const bytes = readFileSync(path);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  variants.push({ api, base, bytes, view: new DataView(api.memory.buffer) });
}
assert.equal(new Set(variants.map(v => v.bytes.toString("base64"))).size, variants.length);
const countMasks = bytes => {
  const module = binaryen.readBinary(bytes);
  try {
    return (module.emitText().match(/i8x16\.bitmask/g) ?? []).length;
  } finally {
    module.dispose();
  }
};
const masks = countMasks(variants[2].bytes);
assert.ok(masks > 0);
assert.equal(countMasks(variants[4].bytes), 0);

const methods = ["wide", "afterNewline", "residual", "raw"];
function call(api, base, method, start, end) {
  try {
    return (api[method](base + start, base + end) >>> 0) - base;
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return "trap";
  }
}
function check(method, start, end, expected) {
  const reference = call(variants[0].api, variants[0].base, method, start, end);
  for (const { api, base } of variants.slice(1)) {
    const actual = call(api, base, method, start, end);
    if (actual !== reference) assert.equal(actual, reference, `${method}, span ${start}:${end}`);
  }
  if (expected !== undefined && reference !== expected)
    assert.equal(reference, expected, `${method}, span ${start}:${end}`);
}

// Check every UTF-16 value in each vector lane. The last unit
// terminates the all-space input so the oracle has a fixed end.
for (const { view, base } of variants) {
  for (let i = 0; i < 16; ++i) view.setUint16(base + 1 + 2 * i, 32, true);
  view.setUint16(base + 33, 123, true);
}
for (let lane = 0; lane < 8; ++lane) {
  for (let code = 0; code < 65536; ++code) {
    for (const { view, base } of variants) view.setUint16(base + 1 + 2 * lane, code, true);
    for (const method of ["wide", "afterNewline", "residual"])
      check(method, 1, 35, code === 32 ? 33 : 1 + 2 * lane);
  }
  for (const { view, base } of variants) view.setUint16(base + 1 + 2 * lane, 32, true);
}

// Reach complete four-vector groups and every position in their scalar tails.
for (const length of [78, 80, 82, 142, 144, 146, 514]) {
  const start = 3;
  const end = start + length;
  for (const { view, base } of variants)
    for (let i = start; i < end; i += 2) view.setUint16(base + i, 32, true);
  for (let i = start; i < end; i += 2) {
    for (const { view, base } of variants) view.setUint16(base + i, 123, true);
    for (const method of methods) check(method, start, end, i);
    for (const { view, base } of variants) view.setUint16(base + i, 32, true);
  }
  for (const method of methods) check(method, start, end, end);
}

// Deliberately overstate the span at the end of memory. A failed
// lookahead must trap in the same cases as the original cursor.
for (const available of [...Array.from({ length: 36 }, (_, i) => i), 78, 79, 80, 81, 96, 144]) {
  const start = 65536 - available;
  for (let lane = 0; lane < 18; ++lane) {
    for (const { view, base } of variants) {
      for (let i = 0; i < Math.floor(available / 2); ++i)
        view.setUint16(base + start + 2 * i, i === lane ? 123 : 32, true);
      if (available & 1) view.setUint8(base + 65535, 32);
    }
    for (const length of [available - 1, available, available + 1, available + 16]) {
      for (const method of methods) check(method, start, start + length);
    }
  }
}
console.log("JSON indentation exits matched every UTF-16 lane value, complete groups, clipped spans, and traps.");
