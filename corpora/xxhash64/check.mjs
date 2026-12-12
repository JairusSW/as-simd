import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const expected = "2d767729cf910f032fc2d64bbbe0c39e2c1aa977d561a770550f4fb113d764a4";
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__new ? api.__pin(api.__new(8192, 1)) : api.memory.grow(1) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base, 8192);
  for (let i = 0; i < bytes.length; ++i) bytes[i] = (i * 71) ^ (i >>> 3);
  const digest = createHash("sha256"), word = Buffer.alloc(8);
  for (const len of [...Array(193).keys(), 255, 256, 257, 4095, 4096, 4097])
    for (const offset of [0, 1, 7]) for (const seed of [0n, 0xfedcba9876543210n]) {
      word.writeBigInt64LE(api.hashBytes(base + offset, len, seed));
      digest.update(word);
    }
  assert.equal(digest.digest("hex"), expected, file);
}
console.log("All XXH64 digests matched libxxhash across 1,194 seeded and unaligned inputs per module.");
