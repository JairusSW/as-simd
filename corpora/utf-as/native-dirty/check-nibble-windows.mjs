import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";
import { Parser } from "assemblyscript/dist/assemblyscript.js";
import { shareNibbleWindows } from "../../../transform/lib/nibble-windows.js";

const source = "corpora/utf-as/native-dirty/nibble-window.ts";
const original = readFileSync(source, "utf8");
function match(text, moveLookup) {
  const parser = new Parser();
  parser.parseFile(text, "ordinary.ts", true);
  return shareNibbleWindows(parser, moveLookup);
}

for (const moveLookup of [false, true]) {
  assert.equal(match(original, moveLookup), 1);
  const short = original.replace("  accum = check(d, c, accum);", "");
  assert.equal(match(short, moveLookup), moveLookup ? 0 : 1);
  assert.equal(match(short.replace("  accum = check(c, b, accum);", ""), moveLookup), 0);
  for (const [before, after] of [
    ["return i8x16(126,", "trace++; return i8x16(126,"],
    ["i8x16.splat(15)", "i8x16.splat(31)"],
    ["check(b, a, accum)", "check(b, incoming, accum)\n  b = incoming;"],
    ["  accum = check(b, a, accum);", "  { let b = c; accum = check(b, a, accum); }"],
  ]) {
    assert.ok(original.includes(before));
    assert.equal(match(original.replace(before, after), moveLookup), 0);
  }
}

const out = "build/nibble-windows";
mkdirSync(out, { recursive: true });
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith("AS_SIMD_")));
function build(mode, features = ["--enable", "simd"]) {
  const path = `${out}/${mode}-${features.length}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    source, "--config", "none", "-O3", "--transform", "./transform", ...features, "-o", path,
  ], { env: { ...env, AS_SIMD_TARGET: "x64", AS_SIMD_ENGINE: "v8", AS_SIMD_UTF8_DIRTY_BLOCKS: mode } });
  return readFileSync(path);
}

const control = build("0");
const modes = ["shared-nibbles", "shared-lookup"];
const candidates = modes.map(mode => build(mode));
for (const candidate of candidates) assert.notDeepEqual(candidate, control);
const threads = ["--enable", "simd", "--enable", "threads", "--sharedMemory", "--maximumMemory", "8"];
const shared = build("0", threads);
for (const mode of modes) assert.deepEqual(build(mode, threads), shared);

const modules = await Promise.all([control, ...candidates].map(async bytes => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
  api.memory.grow(1);
  return api;
}));

let seed = 0x1bf791d;
for (let trial = 0; trial < 1024; ++trial) {
  const input = Uint8Array.from({ length: 112 }, (_, i) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return i < 16 ? trial + i & 255 : seed >>> 24;
  });
  for (const [length, trapOn] of [[112, 0], [112, 1], [112, 2], [112, 3], [112, 4], [111, 0], [95, 0]]) {
    const results = modules.map(api => {
      const ptr = api.memory.buffer.byteLength - length;
      const memory = new Uint8Array(api.memory.buffer, ptr);
      memory.set(input.subarray(0, length));
      let trapped = false;
      try {
        api.scan(ptr, trapOn);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      assert.equal(trapped, trapOn !== 0 || length < 112);
      return [trapped, api.trace.value, memory.slice()];
    });
    assert.deepEqual(results[1], results[0]);
    assert.deepEqual(results[2], results[0]);
  }
}
console.log("Both nibble schedules preserve 7,168 results, side effects, and trap boundaries.");
