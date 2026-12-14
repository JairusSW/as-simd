import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(1 << 17);
for (let i = 0; i < input.length / 2; i++) input.writeUInt16LE((i * 40503) & 0xffff, 2 * i);
writeFileSync(fixture, input);

const cases = [
  ["highlightMask", 1, value => Math.min(255, value + 24) > 200],
  ["shadowMask", 1, value => 32 >= Math.max(0, value - 32)],
  ["pcmGate", 2, value => Math.min(32767, value + 7000) >= 31000],
  ["pcmFloor", 2, value => Math.max(-32768, value - 7000) < -32000],
];

for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(6) * 65536;
  const memory = Buffer.from(api.memory.buffer);
  const src = base + 1;
  const dst = src + input.length + 2;
  for (const [name, width, predicate] of cases) {
    const result = (data, p) => predicate(width === 1 ? data[p] : data.readInt16LE(p)) ? 255 : 0;
    const expected = Buffer.alloc(input.length);
    for (let i = 0; i < input.length; i += width) expected.fill(result(input, i), i, i + width);
    memory.set(input, src);
    api[name](dst, src, 0, input.length / 16);
    assert.deepEqual(memory.subarray(dst, dst + input.length), expected, `${path} ${name}`);

    for (const shift of [-3, 0, 3]) {
      // Model the source loop's per-vector read-before-write ordering.
      const region = Buffer.alloc(128, 0xa5);
      input.copy(region, 8, 0, 80);
      memory.set(region, base);
      for (let end = 8; end < 72; end += 16) {
        const block = region.subarray(end, end + 16);
        const vector = Buffer.alloc(16);
        for (let i = 0; i < 16; i += width) vector.fill(result(block, i), i, i + width);
        vector.copy(region, end + shift);
      }
      api[name](base + 8 + shift, base + 8, 0, 4);
      assert.deepEqual(memory.subarray(base, base + region.length), region);
    }
    const end = memory.length;
    input.copy(memory, end - 16, 0, 16);
    memory.fill(0xa5, dst, dst + 32);
    assert.throws(() => api[name](dst, end - 16, 0, 2), WebAssembly.RuntimeError);
    assert.deepEqual(memory.subarray(dst, dst + 16), expected.subarray(0, 16));
    assert.ok(memory.subarray(dst + 16, dst + 32).every(byte => byte === 0xa5));
  }
  console.log(`${path} matched all lane encodings, overlapping vectors, and writes before an input trap`);
}
