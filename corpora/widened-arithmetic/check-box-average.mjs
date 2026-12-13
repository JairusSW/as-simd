import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  const memory = new Uint8Array(api.memory.buffer, base);
  const end = base + memory.length;
  let state = 1;
  const random = () => state = (Math.imul(1664525, state) + 1013904223) >>> 0;
  for (const width of [1, 2]) {
    const filter = width === 1 ? api.boxBlur8 : api.boxBlur16;
    for (const [dst, a, b, blocks] of [
      [2051, 1, 1027, 0],
      [2051, 1, 1027, 39],
      [1, 1, 1027, 40],
      [4, 1, 1027, 41],
      [1030, 1, 1027, 42],
      [2051, 41, 41, 43],
      [2051, 1, 1027, 44],
    ]) {
      for (let i = 0; i < 4096; i++) memory[i] = random() >>> 24;
      if (blocks === 44) {
        for (let i = 0; i < blocks * 16 + width; i++) {
          memory[a + i] = (i >> (i & 3)) & 3;
          memory[b + i] = (i >> ((i + 1) & 3)) & 3;
        }
      }
      const expected = memory.slice(0, 4096);
      const view = new DataView(expected.buffer);
      const get = offset => width === 1 ? view.getUint8(offset) : view.getUint16(offset, true);
      for (let block = 0; block < blocks; block++) {
        const offset = block * 16;
        const lanes = Array.from({ length: 16 / width }, (_, lane) => {
          const i = offset + lane * width;
          return (get(a + i) + get(a + i + width) + get(b + i) + get(b + i + width) + 2) >> 2;
        });
        lanes.forEach((x, lane) => {
          const i = dst + offset + lane * width;
          if (width === 1) view.setUint8(i, x);
          else view.setUint16(i, x, true);
        });
      }
      filter(base + dst, base + a, base + b, blocks);
      assert.deepEqual(memory.slice(0, 4096), expected, file);
    }
    memory.fill(0x55, 0, 64);
    memory.fill(28, 256, 320);
    memory.fill(28, memory.length - 32);
    assert.throws(() => filter(base, base + 256, end - 32, 2), WebAssembly.RuntimeError);
    assert.deepEqual(memory.slice(0, 16), new Uint8Array(16).fill(28), file);
    assert.deepEqual(memory.slice(16, 32), new Uint8Array(16).fill(0x55), file);
    memory.fill(0x55, memory.length - 8);
    assert.throws(() => filter(end - 8, base + 256, base + 256, 1), WebAssembly.RuntimeError);
    assert.deepEqual(memory.slice(-8), new Uint8Array(8).fill(0x55), file);
  }
}
console.log("Four-tap blends match scalar rounding, overlap, and writes before traps.");
