import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(131072);
for (let i = 0; i < 65536; i++) input.writeUInt16LE(i * 40503 & 65535, i * 2);
writeFileSync(fixture, input);
const cases = [
  ["lumaHighlights", 1, "readUInt8", x => x > 200],
  ["pcmFloorMask", 2, "readInt16LE", x => x <= -24000],
  ["pcmHigherMask", 2, "readInt16LE", (x, y) => x > y],
  ["colorKeyMask", 1, "readInt8", x => x === -32],
];
for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(7) * 65536;
  const mem = Buffer.from(api.memory.buffer);
  const src = base + 1, ref = src + input.length + 2, dst = ref + input.length + 4;
  for (const [name, width, read, compare] of cases) {
    const mask = (left, right, start, length) => {
      const result = Buffer.alloc(length);
      for (let i = 0; i < length; i += width)
        result.fill(compare(left[read](start + i), right[read](start + i)) ? 255 : 0, i, i + width);
      return result;
    };
    const pair = Buffer.alloc(input.length);
    const boundaries = name === "pcmHigherMask" ? [0, 1, 32767, 32768, 65535, null] : [0];
    for (const threshold of boundaries) {
      for (let i = 0; i < 65536; i++) pair.writeUInt16LE(threshold ?? (65535 - i), i * 2);
      mem.set(input, src);
      mem.set(pair, ref);
      api[name](dst, src, ref, input.length / 16);
      assert.deepEqual(mem.subarray(dst, dst + input.length), mask(input, pair, 0, input.length), `${path} ${name}`);
    }
    for (const shift of [-3, 0, 3]) {
      const image = Buffer.from(input.subarray(0, 96));
      mem.set(image, src);
      mem.set(pair, ref);
      for (let at = 8; at < 72; at += 16) mask(image, pair, at, 16).copy(image, at + shift);
      api[name](src + 8 + shift, src + 8, ref + 8, 4);
      assert.deepEqual(mem.subarray(src, src + image.length), image, `${path} ${name} overlap ${shift}`);
    }
    mem.set(input.subarray(0, 16), mem.length - 16);
    mem.set(pair, ref);
    mem.fill(0xa5, dst, dst + 32);
    assert.throws(() => api[name](dst, mem.length - 16, ref, 2), WebAssembly.RuntimeError);
    assert.deepEqual(mem.subarray(dst, dst + 16), mask(input, pair, 0, 16));
    assert.deepEqual(mem.subarray(dst + 16, dst + 32), Buffer.alloc(16, 0xa5));
  }
  console.log(`${path} matched lane masks, overlap, and traps`);
}
