import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const twice = [0, 1, 2, 3, 4, 6, 8, 12, 0, -1, -2, -3, -4, -6, -8, -12];
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const a = api.memory.grow(1) * 65536 + 1;
  const b = a + 17;
  const memory = new Uint8Array(api.memory.buffer);
  memory.fill(0, a, b + 16);
  for (let x = 0; x < 256; x++) {
    for (let y = 0; y < 256; y++) {
      const lane = (x + y) & 15;
      memory[a + lane] = x;
      memory[b + lane] = y;
      const units = (twice[x & 15] * twice[y & 15] + twice[x >> 4] * twice[y >> 4]) | 0;
      const expected = units * 0.25;
      assert.equal(api.dotFP4(a, b, 32), expected, `${path} pair ${x},${y}`);
      memory[a + lane] = memory[b + lane] = 0;
    }
  }
  // Exercise carries between polynomial coefficients with every sign
  // pattern across eight maximum-magnitude products.
  const signedBytes = Array.from({ length: 256 }, (_, signs) => {
    let data = 0;
    for (let lane = 0; lane < 8; lane++) data |= (7 | ((signs >> lane & 1) << 3)) << (4 * lane);
    return data;
  });
  const view = new DataView(memory.buffer);
  for (let x = 0; x < 256; x++) for (let y = 0; y < 256; y++) {
    view.setUint32(a, signedBytes[x], true);
    view.setUint32(b, signedBytes[y], true);
    let hits = 0;
    for (let lane = 0; lane < 8; lane++) hits += (x ^ y) >> lane & 1;
    assert.equal(api.dotFP4(a, b, 16), 36 * (8 - 2 * hits), `${path} signed products ${x},${y}`);
  }
  for (const count of [31, 32, 33, 1023, 1024, 1025, 2047, 2048, 2049]) {
    const bytes = Math.ceil(count / 2);
    const right = memory.length - bytes;
    for (let i = 0; i < bytes; i++) {
      memory[a + i] = (Math.imul(i, 43) + 0x72) & 255;
      memory[right + i] = (Math.imul(i, 87) + 0x8f) & 255;
    }
    let expected = 0;
    for (let i = 0; i < count; i++) {
      const shift = (i & 1) << 2;
      expected += twice[(memory[a + (i >> 1)] >> shift) & 15] *
        twice[(memory[right + (i >> 1)] >> shift) & 15];
    }
    assert.equal(api.dotFP4(a, right, count), expected * 0.25, `${path} tail ${count}`);
  }
  console.log(path + " matched all 65,536 packed byte products and exact boundary tails.");
}
