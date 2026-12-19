import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const out = "build/utf-length-structural";
const fixture = "corpora/utf-length/groups/structural.ts";
mkdirSync(out, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(input, output, arch, engine, mode, simd = true, flags = []) {
  const wasm = `${out}/${output}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    input, "--config", "none", ...(simd ? ["--enable", "simd"] : []), "-O3", "--transform",
    "./transform", "-o", wasm, ...flags,
  ], {
    env: {
      ...clean, AS_SIMD_TARGET: arch, AS_SIMD_ENGINE: engine,
      ...(mode === undefined ? {} : { AS_SIMD_UTF16_LENGTH: mode }),
    },
  });
  return wasm;
}

const plain = build(fixture, "plain", "arm64", "v8", "0");
const active = [];
for (const [arch, engine] of [["arm64", "v8"], ["arm64", "jsc"], ["arm64", "wago"], ["x64", "v8"], ["x64", "jsc"]]) {
  const basename = `${arch}-${engine}`;
  const control = build(fixture, basename + "-off", arch, engine, "0");
  const candidate = build(fixture, basename, arch, engine);
  assert.notDeepEqual(readFileSync(candidate), readFileSync(control), basename);
  active.push(candidate);
}
const code = readFileSync(fixture, "utf8");
const unrelated = `${out}/unprintable.ts`;
writeFileSync(unrelated, code +
  "\nfunction unrelated(): i32 { const values: StaticArray<i32> = [1, , 3]; return values[0]; }\n");
const unrelatedActive = build(unrelated, "unprintable", "arm64", "v8");
const unrelatedOff = build(unrelated, "unprintable-off", "arm64", "v8", "0");
assert.notDeepEqual(readFileSync(unrelatedActive), readFileSync(unrelatedOff));
active.push(unrelatedActive);
for (const [name, mutated] of [
  ["permissive-tail", code.replace("next >= 0xe000", "next > 0xe000")],
  ["different-width", code.replace("count -= 2 *", "count -= 3 *")],
  ["different-guard", code.replace("unit + 32 <= units", "unit + 32 < units")],
  ["shadowed-width", code + "\nfunction popcnt<T>(x: T): T { return x; }\n"],
]) {
  assert.notEqual(code, mutated);
  const input = `${out}/${name}.ts`;
  writeFileSync(input, mutated);
  const before = build(input, name + "-off", "arm64", "v8", "0");
  const after = build(input, name, "arm64", "v8");
  assert.deepEqual(readFileSync(after), readFileSync(before), name);
}

const shared = ["--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
for (const [name, simd, flags] of [["shared", true, shared], ["portable", false, []]]) {
  const before = build(fixture, name + "-off", "arm64", "v8", "0", simd, flags);
  const after = build(fixture, name, "arm64", "v8", undefined, simd, flags);
  assert.deepEqual(readFileSync(after), readFileSync(before), name);
  active.push(after);
}

// Two unrelated exports in one module share the generated worker. Check that
// parameter and induction names are bound independently in every dispatch.
const duplicate = `${out}/duplicate.ts`;
writeFileSync(duplicate, code + code.slice(code.indexOf("export function"))
  .replace(/\bmeasureEncoded\b/g, "measureAgain")
  .replace(/\baddress\b/g, "prefix")
  .replace(/\bunit\b/g, "cursor"));
const multiple = build(duplicate, "duplicate", "x64", "jsc");
const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(multiple));
const pointer = api.memory.grow(1) * 65536;
const units = new Uint16Array(api.memory.buffer, pointer, 640);
units.fill(0x800);
units[319] = 0xd800;
units[320] = 0xdc00;
assert.equal(api.measureEncoded(pointer, units.length), 1918);
assert.equal(api.measureAgain(pointer, units.length), 1918);
active.push(multiple);

execFileSync(process.execPath, ["corpora/utf-length/groups/check.mjs", plain, ...active], { stdio: "inherit" });
