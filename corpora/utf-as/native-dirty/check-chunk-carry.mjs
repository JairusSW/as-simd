import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { mergeChunkCarries } from "../../../transform/lib/chunk-carry.js";

const source = "corpora/utf-as/native-dirty/chunk-carry.ts";
const out = "build/chunk-carry";
const original = readFileSync(source, "utf8");
mkdirSync(out, { recursive: true });

function match(text) {
  const parser = new Parser();
  parser.parseFile(text, "ordinary.ts", true);
  return mergeChunkCarries(parser);
}
assert.equal(match(original), 1);
assert.equal(match(original + "\nexport function irrelevant(): i32 { return 9; }\n"), 1);
for (const expression of [
  "i8x16.gt_u(input, i8x16.splat(127))",
  "i8x16.ge_u(input, i8x16.splat(-128))",
  "v128.and(input, i8x16.splat(-128))",
]) {
  assert.equal(match(original.replace("i8x16.sub_sat_u(input, i8x16.splat(-64))", expression)), 1);
}
assert.equal(match(original.replace("i8x16.sub_sat_u", "i8x16.ge_u").replace("i8x16.splat(-64)", "i8x16.splat(127)")), 0);
const sparse = original.replace(/  if \(dirtyA & dirtyB & dirtyC\) \{[^}]+\}\n/, "");
assert.notEqual(sparse, original);
assert.equal(match(sparse), 1);
assert.equal(match(sparse.replace("if (!dirtyA) flags = v128.or(flags, carried);",
  "if (!dirtyA) { flags = v128.or(flags, carried); }")), 1);

for (const [before, after] of [
  ["i8x16.splat(-64)", "i8x16.splat(126)"],
  ["dirtyA && !dirtyB", "dirtyA && !dirtyC"],
  ["check(c, b, flags)", "check(c, a, flags)"],
  ["i8x16.splat(-64)", "load<v128>(0)"],
]) {
  assert.ok(original.includes(before));
  assert.equal(match(original.replace(before, after)), 0);
}
assert.equal(match(original.replace("return i8x16.sub_sat_u", "trace++; return i8x16.sub_sat_u")), 0);

const clean = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(name, profile, features = ["--enable", "simd"]) {
  const output = `${out}/${name}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    source, "--config", "none", "-O3", "--transform", "./transform", ...features, "-o", output,
  ], { env: { ...clean, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8", ...profile } });
  return readFileSync(output);
}
const control = build("off", { AS_SIMD_UTF8_DIRTY_BLOCKS: "0" });
const optimized = build("default", {});
assert.notDeepEqual(optimized, control);
const sharing = ["--enable", "simd", "--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
const shareControl = build("shared-off", { AS_SIMD_UTF8_DIRTY_BLOCKS: "0" }, sharing);
assert.deepEqual(build("shared", {}, sharing), shareControl);
assert.deepEqual(build("portable", {}, []), build("portable-off", { AS_SIMD_UTF8_DIRTY_BLOCKS: "0" }, []));

const modules = await Promise.all([control, optimized, shareControl].map(async bytes => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
  api.memory.grow(1);
  return api;
}));
let seed = 1927;
for (let trial = 0; trial < 2048; trial++) {
  const input = Uint8Array.from({ length: 112 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i < 48 ? seed >>> 25 : seed >>> 24;
  });
  const bits = trial % 8;
  for (let block = 0; block < 3; block++) {
    if (bits & (1 << block)) input[16 * block + (trial >>> 3) % 16] |= 128;
  }
  for (const available of [112, 111, 95]) {
    const results = modules.map(api => {
      const ptr = api.memory.buffer.byteLength - available;
      const memory = new Uint8Array(api.memory.buffer, ptr);
      memory.set(input.subarray(0, available));
      let order;
      try {
        order = api.scan(ptr);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        order = "trap";
      }
      return [order, api.trace.value, memory.slice()];
    });
    assert.deepEqual(results[1], results[0]);
    assert.deepEqual(results[2], results[0]);
  }
}
console.log("Renamed chunk carries matched every dirty pattern, call order, and memory traps.");
