import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(131072);
for (let i = 0; i < input.length; i += 2) input.writeUInt16LE((i * 40503 >>> 1) & 65535, i);
const payload = Buffer.from(input);
for (let i = 0; i < payload.length; i += 132) payload.writeInt32LE(123456, i);
writeFileSync(fixture, payload);

const depths = [-2147483648, -1000001, -1000000, -999999, -1, 0, 123455, 123456,
  123457, 999999, 1000000, 1000001, 2147483647, 123456, 0, 123456];
const cases = [
  { name: "highlightClip", width: 1, read: "readUInt8", predicate: x => Math.min(240, Math.max(16, x)) === 240 },
  { name: "shadowClip", width: 1, read: "readUInt8", predicate: x => Math.min(240, Math.max(16, x)) !== 16 },
  { name: "negativeClip", width: 2, read: "readInt16LE", predicate: x => Math.max(-24000, Math.min(24000, x)) === -24000 },
  { name: "depthMarker", width: 4, read: "readInt32LE", predicate: x => Math.max(-1000000, Math.min(1000000, x)) === 123456 },
  { name: "exposureRail", width: 1, read: "readUInt8", predicate: x => Math.min(255, x + 16) === 255 },
  { name: "pcmUnclipped", width: 2, read: "readInt16LE", predicate: x => Math.max(-32768, x - 5000) !== -32768 },
];

for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(5) * 65536;
  const memory = Buffer.from(api.memory.buffer);
  const src = base + 1, dst = src + input.length + 2;
  for (const { name, width, read, predicate } of cases) {
    const values = Buffer.from(input);
    if (width === 4) for (let i = 0; i < values.length / 4; i++)
      values.writeInt32LE(depths[i % depths.length], i * 4);
    const mask = (bytes, start, length) => {
      const result = Buffer.alloc(length);
      for (let i = 0; i < length; i += width)
        result.fill(predicate(bytes[read](start + i)) ? 255 : 0, i, i + width);
      return result;
    };
    memory.set(values, src);
    api[name](dst, src, 0, values.length / 16);
    assert.deepEqual(memory.subarray(dst, dst + values.length), mask(values, 0, values.length), `${path} ${name}`);
    for (const shift of [-3, 0, 3]) {
      const image = Buffer.from(values.subarray(0, 96));
      memory.set(image, src);
      for (let i = 8; i < 72; i += 16) mask(image, i, 16).copy(image, i + shift);
      api[name](src + 8 + shift, src + 8, 0, 4);
      assert.deepEqual(memory.subarray(src, src + image.length), image, `${path} ${name} overlap ${shift}`);
    }
    memory.set(values.subarray(0, 16), memory.length - 16);
    memory.fill(0xa5, dst, dst + 32);
    assert.throws(() => api[name](dst, memory.length - 16, 0, 2), WebAssembly.RuntimeError);
    assert.deepEqual(memory.subarray(dst, dst + 16), mask(values, 0, 16));
    assert.deepEqual(memory.subarray(dst + 16, dst + 32), Buffer.alloc(16, 0xa5));
    assert.doesNotThrow(() => api[name](memory.length, memory.length, 0, 0));
  }
  console.log(`${path} matched the clipping oracle on disjoint buffers, overlap, and traps`);
}
