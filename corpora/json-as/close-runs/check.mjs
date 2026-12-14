import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";

const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = process.env.AS_SIMD_JSON_CLOSE_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
const out = resolve("build/json-close-runs/check");
mkdirSync(out, { recursive: true });
const files = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", revision + ":assembly"], { encoding: "utf8" })
  .trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const archive = execFileSync("git", ["-C", checkout, "archive", revision, ...files, "lib", "transform", "package.json"],
  { maxBuffer: 16 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", out], { input: archive });
try { symlinkSync(checkout + "/node_modules", out + "/node_modules"); }
catch (error) { if (error.code !== "EEXIST") throw error; }

const cursor = out + "/assembly/deserialize/cursor.ts";
writeFileSync(cursor, readFileSync(cursor, "utf8") + `
export function walk(start: usize, end: usize, depth: i32): usize {
  return skipCheckedValue(start, end, depth);
}
export function walkPretty(start: usize, end: usize, depth: i32): usize {
  return skipCheckedValue<f32>(start, end, depth);
}
export function walkCompact(start: usize, end: usize, depth: i32): usize {
  return skipCheckedValue<i64>(start, end, depth);
}
export function stack(): usize { return DISCARD_CONTAINERS; }
`);
writeFileSync(out + "/entry.ts", 'export { walk, walkPretty, walkCompact, stack } from "./assembly/deserialize/cursor";\n');
const modes = ["0", "run", "word"];
const modules = [];
for (const mode of modes) {
  const file = out + "/" + mode + ".wasm";
  const build = spawnSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", file],
  { env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_JSON_CLOSE_RUNS: mode, AS_SIMD_OPTIMIZE_DEBUG: "1" },
  encoding: "utf8" });
  assert.equal(build.status, 0, build.stderr);
  if (mode !== "0") assert.match(build.stderr, /grouped consecutive JSON closing tokens/);
  const bytes = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  modules.push({ api, memory: new Uint8Array(api.memory.buffer), binary: bytes.toString("base64") });
}
assert.equal(new Set(modules.map(entry => entry.binary)).size, modes.length);

function nested(depth, spaces) {
  let text = "5";
  for (let i = 0; i < depth; ++i) text = i % 3 ? "[" + text + spaces + "]" : '{"v":' + text + spaces + "}";
  return text;
}

function compare(text, outer, available, claimed, expected, stackOffset) {
  const input = Buffer.from(text, "utf16le");
  for (const name of ["walk", "walkPretty", "walkCompact"]) {
    const result = modules.map(({ api, memory }) => {
      const stack = api.stack();
      const start = stackOffset === undefined ? memory.length - available : stack + stackOffset;
      const length = Math.min(input.length, available);
      memory.fill(0x23, start, start + available);
      memory.fill(0xa5, stack, stack + 256);
      memory.set(input.subarray(0, length), start);
      let returned;
      try {
        const value = api[name](start, start + claimed, outer) >>> 0;
        returned = value ? value - start : 0;
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        returned = "trap";
      }
      return [returned, memory.slice(stack, stack + 256)];
    });
    for (const [i, entry] of result.slice(1).entries())
      assert.deepEqual(entry, result[0], `${modes[i + 1]} ${name}, ${outer}, ${available}, ${claimed}, ${text}`);
    if (expected !== undefined) assert.equal(result[0][0], expected, name);
  }
}

for (const outer of [0, 1, 200, 255, 256, 257]) {
  for (const depth of [1, 2, 3, 4, 5, 8, 16, 31, 32, 63, 64, 255, 256, 257]) {
    for (const spaces of ["", " \r\n "]) {
      const text = nested(depth, spaces);
      const expected = outer + depth <= 256 ? text.length * 2 : 0;
      compare(text, outer, text.length * 2 + 21, text.length * 2, expected);
      const end = nested(depth, "");
      for (let cut = 0; cut < Math.min(depth, 5); ++cut) {
        const bad = end.slice(0, end.length - 1 - cut) + ")" + end.slice(end.length - cut);
        compare(bad, outer, bad.length * 2 + 1, bad.length * 2, 0);
        for (const tail of [0, 1, 2, 3])
          compare(end, outer, (end.length - cut) * 2 - tail, end.length * 2 + 16);
      }
    }
  }
}
for (const offset of [0, 1, 8, 17, 32, 64]) {
  const text = nested(12, "");
  compare(text, 0, text.length * 2, text.length * 2, undefined, offset);
}
for (const depth of [2, 4, 8, 16, 64]) {
  const text = "[" + nested(depth, "") + "," + nested(depth, " ") + ',{"text":"]}]]"},null]';
  compare(text + ",[]", 0, text.length * 2 + 21, (text.length + 3) * 2, text.length * 2);
}
console.log("JSON close schedules matched nested grammar, depth limits, scratch writes, and traps.");
