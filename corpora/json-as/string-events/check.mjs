import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const checkout = resolve(process.env.JSON_AS_DIR ?? "../json-as");
const rev = process.env.AS_SIMD_JSON_EVENTS_REVISION ?? "05a114f0f7223ee59513ea6c56a856933496fa58";
const out = resolve(process.env.AS_SIMD_JSON_EVENTS_CHECK ?? "build/json-string-events/check");
mkdirSync(out, { recursive: true });
const sourceFiles = execFileSync("git", ["-C", checkout, "ls-tree", "--name-only", rev + ":assembly"], { encoding: "utf8" })
  .trim().split("\n").filter(name => !name.startsWith("__")).map(name => "assembly/" + name);
const archive = execFileSync("git", ["-C", checkout, "archive", rev, ...sourceFiles, "lib", "transform", "package.json"],
  { maxBuffer: 16 * 1024 * 1024 });
execFileSync("tar", ["-xf", "-", "-C", out], { input: archive });
try { symlinkSync(checkout + "/node_modules", out + "/node_modules"); }
catch (error) { if (error.code !== "EEXIST") throw error; }

const cursor = out + "/assembly/deserialize/cursor.ts";
writeFileSync(cursor, readFileSync(cursor, "utf8") + `
export function discard(start: usize, end: usize): usize { return plainStringEnd(start, end); }
export function owned(start: usize, end: usize): usize { return plainStringEnd<bool>(start, end); }
`);
writeFileSync(out + "/entry.ts", 'export { discard, owned } from "./assembly/deserialize/cursor";\n');
const modules = [];
const modes = process.env.AS_SIMD_JSON_EVENTS_CHECK_MODES?.split(",") ??
  ["0", "pair", "tail", "both", "long", "long-gp", "exact", "resume", "tiles", "tiles-gp", "owned-mask", "owned-nibbles"];
assert.equal(modes[0], "0");
for (const mode of modes) {
  const file = out + "/" + mode + ".wasm";
  const clamped = mode === "clamped-byte-sets";
  const build = spawnSync("node_modules/.bin/asc", [out + "/entry.ts", "--config", "none", "--enable", "simd",
    "--transform", out + "/transform", "--transform", "./transform", "-O3", "-o", file,
    ...(clamped ? ["-t", out + "/" + mode + ".wat"] : [])],
  { env: { ...process.env, JSON_MODE: "SIMD", JSON_STRICT: "true", JSON_CACHE: "0",
    AS_SIMD_TARGET: "arm64", AS_SIMD_ENGINE: "v8",
    AS_SIMD_CLAMPED_BYTE_SETS: clamped ? "1" : "0",
    AS_SIMD_JSON_STRING_EVENTS: clamped ? "0" : mode, AS_SIMD_OPTIMIZE_DEBUG: "1" },
    encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  assert.equal(build.status, 0, build.stderr);
  if (clamped) {
    const text = readFileSync(out + "/" + mode + ".wat", "utf8");
    assert.match(text, /i8x16\.max_s/);
    assert.match(text, /i8x16\.max_u/);
    assert.match(text, /i8x16\.swizzle/);
  } else if (mode !== "0") assert.match(build.stderr, /scheduled exact JSON cursor string events/);
  const bytes = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  modules.push({ api, base, view: new DataView(api.memory.buffer), hash: bytes.toString("base64") });
}
assert.equal(new Set(modules.map(entry => entry.hash)).size, modes.length);

function invoke(entry, method, start, end) {
  try { return (entry.api[method](entry.base + start, entry.base + end) >>> 0) - entry.base; }
  catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return "trap";
  }
}
for (const length of [8, 16, 32, 48, 64, 96]) {
  for (const { view, base } of modules) {
    for (let lane = 0; lane < length; ++lane) view.setUint16(base + 1 + lane * 2, 0xe041, true);
    view.setUint16(base + 1 + length * 2, 34, true);
  }
  for (let lane = 0; lane < length; ++lane) {
    for (let code = 0; code < 65536; ++code) {
      for (const { view, base } of modules) view.setUint16(base + 1 + lane * 2, code, true);
      const expected = 1 + 2 * (code < 32 || code === 34 || code === 92 ? lane : length);
      for (const entry of modules) {
        for (const method of ["discard", "owned"]) {
          const actual = invoke(entry, method, 1, 3 + length * 2);
          if (actual !== expected) assert.equal(actual, expected, `${method}, length ${length}, lane ${lane}, unit ${code}`);
        }
      }
    }
    for (const { view, base } of modules) view.setUint16(base + 1 + lane * 2, 0xe041, true);
  }
}

for (let available = 1; available <= 161; ++available) {
  const start = 65536 - available;
  for (let hit = 0; hit <= available / 2; ++hit) {
    for (const { view, base } of modules)
      for (let lane = 0; lane < available >> 1; ++lane)
        view.setUint16(base + start + 2 * lane, lane === hit ? 92 : 0xe041, true);
    for (const length of [available - 1, available, available + 1, available + 16, available + 32]) {
      for (const method of ["discard", "owned"]) {
        const reference = invoke(modules[0], method, start, start + length);
        for (const entry of modules.slice(1)) {
          assert.equal(invoke(entry, method, start, start + length), reference,
            `${method} at ${available} remaining bytes, length ${length}, event ${hit}`);
        }
      }
    }
  }
}
const nibbles = modules[modes.indexOf("owned-nibbles")];
if (nibbles) {
  const { base, view } = nibbles;
  const events = [0, 34, 92];
  view.setUint16(base + 33, 34, true);
  for (let mask = 0; mask < 65536; ++mask) {
    for (let lane = 0; lane < 16; ++lane)
      view.setUint16(base + 1 + 2 * lane, mask & (1 << lane) ? events[lane % events.length] : 0xe041, true);
    const expected = mask ? 1 + 2 * (31 - Math.clz32(mask & -mask)) : 33;
    assert.equal(invoke(nibbles, "owned", 1, 35), expected, "packed event mask " + mask);
  }
}
console.log("JSON string-event schedules matched the UTF-16 event oracle and original trap order.");
