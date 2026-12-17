import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
for (const file of files) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const start = api.memory.grow(2) * 65536;
  const bytes = new Uint8Array(api.memory.buffer);
  const memory = new DataView(bytes.buffer);
  if (api.countPrefix) {
    const src = start + 19;
    const prefix = api.prefix();
    for (const count of [0, 15, 16, 17, 127, 128, 129, 255, 256, 257, 513]) {
      for (const fill of [i => i & 255, () => prefix, () => 10]) {
        let hits = 13;
        let breaks = 17;
        for (let i = 0; i < count * 16; i++) {
          const value = fill(i);
          bytes[src + i] = value;
          hits += (value & 192) === prefix;
          breaks += value === 10;
        }
        api.countPrefix(start, src, count);
        assert.deepEqual([0, 4].map(i => memory.getUint32(start + i, true)), [hits, breaks], file);
      }
    }
    continue;
  }
  if (api.observed) {
    const src = start + 19;
    const dst = start;
    for (const count of [0, 1, 7, 15, 16, 17, 127, 128, 129, 143, 144, 145, 256, 513]) {
      for (let i = 0; i < count * 16; i++) bytes[src + i] = [10, 128, 0, 13][i & 3];
      api.observed(dst, src, count);
      assert.deepEqual([0, 4, 8].map(i => memory.getUint32(dst + i, true)),
        [13 + count * 12, 17 + count * 4, count * 2], file + ": observed");
      api.dependent(dst, src, count);
      assert.deepEqual([0, 4].map(i => memory.getUint32(dst + i, true)),
        [count * 4, count * 4], file + ": dependent");
    }
    continue;
  }
  for (const name of ["summarizeJson", "summarizeCsv"]) {
    function expected(src, blocks) {
      const totals = [0, 0, 0];
      for (let i = src; i < src + 16 * blocks; i++) {
        const value = bytes[i];
        const line = value === 10 || value === 13;
        if (name === "summarizeJson") {
          totals[0] += value < 32 || value === 34 || value === 92;
          totals[1] += line || value === 9 || value === 32;
          totals[2] += (value & 192) !== 128;
        } else {
          totals[0] += value === 34;
          totals[1] += line || value === 44;
          totals[2] += line;
        }
      }
      return totals;
    }
    for (const count of [0, 1, 2, 7, 8, 15, 16, 17, 18, 19, 20, 127, 128, 129, 143, 144, 145, 255, 256, 257, 513, 8191]) {
      for (const [src, dst, fill] of [
        [start + 7, start + 5, i => (i * 19 + (i >>> 3) * 31) & 255],
        [start + 7, start, () => 10],
        [start + 7, start, () => 128],
        [start + 7, start, i => i & 255],
        [bytes.length - 16 * count, start, i => [0, 9, 10, 13, 32, 34, 44, 92, 128, 191, 192][i % 11]],
      ]) {
        for (let i = 0; i < count * 16; i++) bytes[src + i] = fill(i);
        const want = expected(src, count);
        api[name](dst, src, count);
        assert.deepEqual([0, 4, 8].map(i => memory.getUint32(dst + i, true)), want, file + ": " + name);
      }
    }
    for (const count of [1, 16, 17, 128, 256]) {
      bytes.fill(0x7e, start, start + 16);
      assert.throws(() => api[name](start, bytes.length - 16 * count + 1, count), WebAssembly.RuntimeError);
      assert.deepEqual([...bytes.subarray(start, start + 16)], Array(16).fill(0x7e));
    }
  }
}
console.log("Text statistics matched the byte oracle, batch boundaries, overlap and traps.");
