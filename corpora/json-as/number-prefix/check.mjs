import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = process.env.AS_SIMD_JSON_NUMBER_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
const out = resolve(process.env.AS_SIMD_JSON_NUMBER_CHECK ?? "build/json-number-prefix/check", revision);
mkdirSync(out, { recursive: true });
const sources = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"],
  { encoding: "utf8" }).trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const archive = execFileSync("git", ["-C", checkout, "archive", revision, ...sources, "lib", "transform", "package.json"],
  { maxBuffer: 16 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", out], { input: archive });
try { symlinkSync(checkout + "/node_modules", out + "/node_modules"); }
catch (error) { if (error.code !== "EEXIST") throw error; }

const cursor = out + "/assembly/deserialize/cursor.ts";
writeFileSync(cursor, readFileSync(cursor, "utf8") + `
export function number(start: usize, end: usize): usize {
  return skipCursorNumber(start, end);
}
export function array(start: usize, end: usize): usize {
  return skipCheckedValue(start, end);
}
`);
writeFileSync(out + "/entry.ts", 'export { number, array } from "./assembly/deserialize/cursor";\n');
const modules = [];
for (const mode of ["0", "word", "peel"]) {
  const file = out + "/" + mode + ".wasm";
  const build = spawnSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", file],
  { env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_JSON_NUMBER_PREFIX: mode, AS_SIMD_OPTIMIZE_DEBUG: "1" },
    encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  if (mode !== "0") assert.match(build.stderr, /packed the short JSON number prefix/);
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  modules.push({ api, base, view: new DataView(api.memory.buffer) });
}

function put(offset, text) {
  const bytes = Buffer.from(text, "utf16le");
  for (const { view, base } of modules) new Uint8Array(view.buffer, base + offset, bytes.length).set(bytes);
  return bytes.length;
}

function compare(method, start, end) {
  let expected;
  for (const [index, { api, base }] of modules.entries()) {
    let result;
    try {
      const ptr = api[method](base + start, base + end) >>> 0;
      result = ptr ? ptr - base : 0;
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (index === 0) expected = result;
    else if (result !== expected) {
      const view = modules[index].view;
      const units = [];
      for (let address = base + start; address + 2 <= Math.min(view.byteLength, base + end); address += 2)
        units.push(view.getUint16(address, true).toString(16));
      assert.equal(result, expected, `${index}/${method} at ${start}..${end} with units ${units.join(" ")}`);
    }
  }
  return expected;
}

// Exhaust every UTF-16 unit in each position of the packed prefix.
const start = 65;
const text = "198760123456789e+42,";
const length = put(start, text);
for (let lane = 1; lane <= 5; ++lane) {
  for (let code = 0; code <= 0xffff; ++code) {
    for (const { view, base } of modules) view.setUint16(base + start + lane * 2, code, true);
    compare("number", start, start + length);
  }
  put(start, text);
}

for (const token of ["1", "0", "-0", "09", "2.48", "-123.456e-787", "10E+89", "17.", "2e", "-",
  "1234567891234567891234567890.1345678913456789e+10101", "10203e-"]) {
  const array = "[" + token + ",0]";
  const size = put(start, array);
  let valid;
  try { JSON.parse(array); valid = true; }
  catch { valid = false; }
  assert.equal(compare("array", start, start + size), valid ? start + size : 0, array);
  for (let length = 0; length <= size; ++length) compare("array", start, start + length);
}

// Every ordering of an early return and a potentially trapping read, both
// at a mapped page seam and at the end of linear memory.
for (const seam of [65536, 131072]) {
  for (let before = 1; before <= 19; ++before) {
    const start = seam - before;
    const lanes = seam === 131072 ? before >> 1 : 12;
    for (let stop = 1; stop <= lanes; ++stop) {
      put(start, "7".repeat(stop) + (stop < lanes ? ",7".padEnd(lanes - stop, "7").slice(0, lanes - stop) : ""));
      for (let bytes = 0; bytes <= 30; ++bytes) compare("number", start, start + bytes);
    }
  }
}
console.log("Packed number prefixes matched all UTF-16 lanes, JSON grammar, and memory traps.");
