import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

const dir = "build/palette-pairs";
mkdirSync(dir, { recursive: true });
const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("AS_SIMD_")));
const entry = "corpora/float-formats/palette-pairs.ts";
const effectful = `${dir}/effectful.ts`;
writeFileSync(effectful, readFileSync(entry, "utf8")
  .replace('"./palette-pairs-map"', '"../../corpora/float-formats/palette-pairs-map"')
  .replace("const bits: u64 = readChunk(src, lanes);", "const bits: u64 = readAndWrite(src, lanes);") + `
function readAndWrite(src: usize, lanes: i32): u64 {
  store<u8>(src, 7);
  return readChunk(src, lanes);
}
`);

async function expand(source, profile) {
  const output = `${dir}/${source === entry ? "plain" : "effectful"}-${profile}.wasm`;
  execFileSync("node_modules/.bin/asc", [
    source, "--config", "none", "--disable", "simd",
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
  return { wasm, words: new Uint32Array(memory.buffer, dst, count), firstByte: memory[src] };
}

const plain = await expand(entry, "0");
const optimized = await expand(entry, "signed-padded");
assert.notDeepEqual(optimized.wasm, plain.wasm);
assert.ok(plain.words.every(word => word === 0xb0390000));
assert.deepEqual(optimized.words, plain.words);
const control = await expand(effectful, "0");
const declined = await expand(effectful, "signed-padded");
assert.deepEqual(declined.wasm, control.wasm);
assert.equal(declined.firstByte, 7);
console.log("The compact-pair matcher follows renamed imports and preserves an effectful reader.");
