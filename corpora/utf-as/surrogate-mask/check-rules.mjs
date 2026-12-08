import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [plain, auto] = process.argv.slice(2);
const instances = await Promise.all([plain, auto].map(async path => {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return exports;
}));
for (const e of instances) {
  const mem = new Int32Array(e.memory.buffer, 0, 8);
  const lattice = [-2147483648, -20, -19, -18, -1, 0, 31, 127, 2147483647];
  for (const a of lattice) for (const b of lattice) for (const c of lattice) {
    mem.set([a, b, c, -20]);
    assert.equal(e.mask(0, 16), Number(a < -19) | Number(b < -19) << 1 | Number(c < -19) << 2);
    assert.equal(mem[4], a ^ b ^ c);
    assert.equal(e.differentBits(0), Number(b < -19) | Number(a < -19) << 1 | Number(c < -19) << 2);
  }
  for (let i = -2048; i < 2048; i += 4) {
    const values = [i, i + 1, i + 2, i + 3];
    mem.set(values);
    e.tags(0, 16);
    assert.deepEqual([...mem.subarray(4)], values.map(x => ((x & 0x7ff) + 0x8000) |
      (((x & 0x3f) + 0x40) << 16)));
    e.carry(0, 16);
    assert.deepEqual([...mem.subarray(4)], values.map(x => ((x & 0x7ff) + 0x8000) |
      (((x & 0x7f) + 0x40) << 16)));
  }
}
console.log("Lane dispatch and packed tags matched their scalar oracles, including live extracts and carries.");
