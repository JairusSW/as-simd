import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const first = Buffer.alloc(131072);
const second = Buffer.alloc(first.length);
for (let i = 0; i < 65536; i++) {
  first.writeUInt16LE((i * 40503) & 65535, i * 2);
  second.writeUInt16LE((i * 49663 + 1) & 65535, i * 2);
}
writeFileSync(fixture, Buffer.concat([first, second]));

const cases = [
  ["lumaIncrease", 1, "readUInt8", (a, b) => a > b],
  ["signedPixelMatch", 1, "readInt8", (a, b) => a === b],
  ["pcmFalling", 2, "readInt16LE", (a, b) => a < b],
  ["depthAtMost", 2, "readUInt16LE", (a, b) => a <= b],
];
for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(7) * 65536;
  const memory = Buffer.from(api.memory.buffer);
  const a = base + 1, b = a + first.length + 2, dst = b + second.length + 4;
  for (const [name, width, read, compare] of cases) {
    const expected = Buffer.alloc(first.length);
    const gate = (x, y, dest, start, bytes) => {
      for (let i = 0; i < bytes; i += width)
        dest.fill(compare(x[read](i), y[read](i)) ? 255 : 0, start + i, start + i + width);
    };
    const boundary = [-32768, -1, 0, 1, 32767, 32768, 65535];
    for (const sample of width === 1 ? [0] : [...boundary, null]) {
      for (let i = 0; i < 65536; i++) {
        if (width === 1) {
          first[i] = i >> 8;
          second[i] = i & 255;
        } else {
          first.writeUInt16LE(i, i * 2);
          second.writeUInt16LE(((sample ?? (65535 - i)) & 65535), i * 2);
        }
      }
      const bytes = 65536 * width;
      gate(first, second, expected, 0, bytes);
      memory.set(first, a);
      memory.set(second, b);
      api[name](dst, a, b, bytes / 16);
      assert.deepEqual(memory.subarray(dst, dst + bytes), expected.subarray(0, bytes), `${path} ${name} ${sample}`);
    }
    for (const shift of [-3, 0, 3]) {
      const left = Buffer.alloc(96, 0xa5);
      first.copy(left, 8, 0, 64);
      memory.set(left, a);
      for (let i = 0; i < 64; i += 16) {
        const result = Buffer.alloc(16);
        gate(left.subarray(8 + i), second.subarray(i), result, 0, 16);
        result.copy(left, 8 + i + shift);
      }
      api[name](a + 8 + shift, a + 8, b, 4);
      assert.deepEqual(memory.subarray(a, a + left.length), left);
    }
    memory.set(second.subarray(0, 16), memory.length - 16);
    memory.set(first, a);
    memory.fill(0xa5, dst, dst + 32);
    assert.throws(() => api[name](dst, a, memory.length - 16, 2), WebAssembly.RuntimeError);
    assert.deepEqual(memory.subarray(dst, dst + 16), expected.subarray(0, 16));
    assert.deepEqual(memory.subarray(dst + 16, dst + 32), Buffer.alloc(16, 0xa5));
  }
  console.log(`${path} matched exhaustive byte pairs, halfword boundary pairs, overlaps and traps`);
}
