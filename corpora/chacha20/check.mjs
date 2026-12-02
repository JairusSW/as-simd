import assert from "node:assert/strict";
import { createCipheriv, createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const blocks = 1024;
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__new ? api.__pin(api.__new(3 * 65536, 1)) : api.memory.grow(3) * 65536;
  const src = base + 1;
  const dst = src + blocks * 64 + 3;

  for (const counter of [0, 1, 0x80000000, 0xfffffc00]) {
    const key = createHash("sha256").update(String(counter)).digest();
    const iv = Buffer.from(key.subarray(8, 24));
    iv.writeUInt32LE(counter);
    const cipher = createCipheriv("chacha20", key, iv);
    const expected = Buffer.concat([cipher.update(Buffer.alloc(blocks * 64)), cipher.final()]);
    const bytes = Buffer.from(api.memory.buffer);
    for (let i = 0; i < blocks; ++i) {
      const state = src + i * 64;
      bytes.write("expand 32-byte k", state, "ascii");
      key.copy(bytes, state + 16);
      iv.copy(bytes, state + 48);
      bytes.writeUInt32LE(counter + i, state + 48);
    }
    api.chachaBlocks(dst, src, 0, blocks * 4);
    assert.deepEqual(Buffer.from(api.memory.buffer, dst, expected.length), expected, file);
  }
  if (api.__unpin) api.__unpin(base);
}
console.log("Each ChaCha20 implementation matched OpenSSL on 4,096 keystream blocks.");
