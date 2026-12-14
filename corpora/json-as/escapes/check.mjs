import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const revision = process.env.AS_SIMD_JSON_EVENTS_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
const out = resolve(process.env.AS_SIMD_JSON_ESCAPE_CHECK ?? "build/json-escape-check");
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
export function escape(start: usize, end: usize): usize { return skipCursorStringEscape(start, end); }
export function skip(start: usize, end: usize): usize { return skipCursorString(start, end); }
export function vector(start: usize, end: usize): usize { return skipCursorString<i32, bool>(start, end); }
export function table(start: usize, end: usize): usize { return skipCursorString<bool>(start, end); }
`);
writeFileSync(out + "/entry.ts", 'export { escape, skip, vector, table, readCursorRootString as owned } from "./assembly/deserialize/cursor";\n');

const modules = [];
for (const mode of ["0", "1"]) {
  const file = out + "/" + mode + ".wasm";
  const build = spawnSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", file],
  { env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8", AS_SIMD_JSON_ESCAPES: mode, AS_SIMD_OPTIMIZE_DEBUG: "1" },
    encoding: "utf8", stdio: ["ignore", "ignore", "pipe"] });
  assert.equal(build.status, 0, build.stderr);
  if (mode === "1") assert.match(build.stderr, /packed JSON cursor escape decoding/);
  const bytes = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  modules.push({ api, base, bytes });
}
assert.notDeepEqual(modules[0].bytes, modules[1].bytes);

function decoded(api, pointer) {
  if (!pointer) return null;
  const view = new DataView(api.memory.buffer);
  const count = view.getUint32(pointer - 4, true) >> 1;
  return String.fromCharCode(...Array.from({ length: count }, (_, i) => view.getUint16(pointer + i * 2, true)));
}

const valid = (source, expected) => {
  for (const { api, base } of modules) {
    const ptr = base + 1;
    const end = ptr + source.length * 2;
    const view = new DataView(api.memory.buffer);
    for (let i = 0; i < source.length; ++i) view.setUint16(ptr + i * 2, source.charCodeAt(i), true);
    for (const method of ["skip", "vector", "table"]) {
      const actual = api[method](ptr, end);
      if (actual !== (expected === null ? 0 : end))
        assert.equal(actual, expected === null ? 0 : end, method + " input " + JSON.stringify(source));
    }
    const actual = decoded(api, api.owned(ptr, end));
    if (actual !== expected) assert.equal(actual, expected, "owned input " + JSON.stringify(source));
  }
};

const short = new Map([...'"\\/bfnrt'].map(c => [c, JSON.parse('"\\' + c + '"')]));
for (let code = 0; code < 65536; ++code) {
  const ch = String.fromCharCode(code);
  valid('"\\n\\' + ch + '\\r"', short.has(ch) ? "\n" + short.get(ch) + "\r" : null);
}

for (let code = 0; code < 65536; ++code) {
  const units = code.toString(16).padStart(4, "0");
  valid('"sample\\u' + (code & 1 ? units.toUpperCase() : units) + '\\t"', "sample" + String.fromCharCode(code) + "\t");
}
const hex = /^[0-9a-fA-F]$/;
for (let lane = 0; lane < 4; ++lane) {
  for (let code = 0; code < 65536; ++code) {
    const ch = String.fromCharCode(code);
    const units = "e51F".slice(0, lane) + ch + "e51F".slice(lane + 1);
    valid('"\\u' + units + '"', hex.test(ch) ? String.fromCharCode(parseInt(units, 16)) : null);
  }
}
for (const source of ['"\\', '"\\u', '"\\u0', '"\\u001', '"\\uABCD', '"\\t',
  '"\\t\\n', '"\\r\\u001"', '"\\t\\t\\q"', '"' + "p".repeat(35) + '\\n\\t"']) {
  let expected = null;
  try { expected = JSON.parse(source); } catch {}
  valid(source, expected);
}

// Compare return and trap behavior at both aligned and unaligned ends.
// Keep the escape helpers free of allocations during these probes.
for (let available = 1; available <= 48; ++available) {
  for (const text of ['"\\t\\u1234"', '"\\n\\n\\\\\\n"', '"\\u0q00"', '\\t\\u1234']) {
    for (const size of [available - 1, available, available + 1, available + 32]) {
      for (const method of ["skip", "vector", "table", "escape"]) {
        const results = modules.map(({ api }) => {
          const view = new DataView(api.memory.buffer);
          const ptr = view.byteLength - available;
          for (let i = 0; i < available >> 1; ++i) view.setUint16(ptr + 2 * i, text.charCodeAt(i) || 0x41, true);
          try {
            const result = api[method](ptr, ptr + size);
            return result === 0 ? 0 : result - ptr;
          } catch (error) {
            assert.ok(error instanceof WebAssembly.RuntimeError);
            return "trap";
          }
        });
        assert.equal(results[1], results[0], method + " at " + available + " available bytes, span " + size);
      }
    }
  }
}
console.log("Packed JSON escape decoding matched all short escapes, Unicode values, invalid hex lanes, and page-edge traps.");
