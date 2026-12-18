import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync } from "node:fs";

const dir = "build/palette-pairs";
mkdirSync(dir, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));

async function expand(profile) {
  const output = `${dir}/${profile}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    "corpora/float-formats/palette-pairs.ts", "--config", "none", "--disable", "simd",
    "-O3", "--transform", "./transform", "-o", output,
  ], { env: { ...clean, AS_SIMD_COMPACT_DECODE_PAIRS: profile } });
  const wasm = readFileSync(output);
  const { instance: { exports } } = await WebAssembly.instantiate(wasm);
  const src = exports.memory.grow(1) * 65536;
  const dst = src + 2048;
  const count = 1024;
  const memory = new Uint8Array(exports.memory.buffer);
  memory.fill(255, src, src + count * 3 / 4);
  exports.expand(dst, src, count);
  return { wasm, words: new Uint32Array(memory.buffer, dst, count) };
}

const plain = await expand("0");
const optimized = await expand("signed-padded");
assert.notDeepEqual(optimized.wasm, plain.wasm);
assert.ok(plain.words.every(word => word === 0xb0390000));
assert.deepEqual(optimized.words, plain.words);
console.log("The structural compact-pair matcher optimized an independent six-bit palette.");
