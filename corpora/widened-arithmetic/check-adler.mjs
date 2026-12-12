import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inflateSync } from "node:zlib";

const input = readFileSync(process.env.AS_SIMD_CORPUS_INPUT ?? "build/twitter.min.json");
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(17) * 65536 + 1;
  const dst = src + input.length + 3;
  const memory = Buffer.from(api.memory.buffer);
  input.copy(memory, src);
  for (const blocks of [0, 1, 346, 347, 348, 4095, 4096, 4097, Math.floor(input.length / 16)]) {
    const bytes = api.encodeStored(dst, src, 0, blocks);
    assert.deepEqual(inflateSync(memory.subarray(dst, dst + bytes)), input.subarray(0, blocks * 16), path);
  }
}
console.log("Complete zlib output matches the input across Adler and DEFLATE block boundaries.");
