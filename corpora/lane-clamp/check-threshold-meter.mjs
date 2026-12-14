import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(1 << 17);
for (let i = 0; i < input.length / 2; ++i) input.writeUInt16LE((40503 * i) & 0xffff, 2 * i);
writeFileSync(fixture, input);

const cases = [
  ["highlightMeter", 1, value => Math.min(255, value + 24), value => value > 200, 255, 0],
  ["shadowMeter", 1, value => Math.max(0, value - 32), value => value <= 32, 0, 255],
  ["pcmGateMeter", 2, value => Math.min(32767, value + 7000), value => value === 32767, 32767, -32768],
  ["pcmFloorMeter", 2, value => Math.max(-32768, value - 7000), value => value === -32768, -32768, 32767],
];
const read = (buffer, offset, width) => width === 1 ? buffer[offset] : buffer.readInt16LE(offset);
const write = (buffer, offset, width, value) => {
  if (width === 1) buffer[offset] = value;
  else buffer.writeInt16LE(value, offset);
};

for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__pin(api.__new(6 * 65536, 1));
  let memory = Buffer.from(api.memory.buffer);
  const refresh = () => {
    if (memory.buffer !== api.memory.buffer) memory = Buffer.from(api.memory.buffer);
  };
  const src = base + 1;
  const dst = src + input.length + 2;
  for (const [name, width, render, test, always, never] of cases) {
    const count = bytes => {
      let result = 0;
      for (let i = 0; i < bytes.length; i += width) result += Number(test(read(bytes, i, width)));
      return result;
    };
    const expected = Buffer.alloc(input.length);
    for (let i = 0; i < input.length; i += width) write(expected, i, width, render(read(input, i, width)));
    for (const blocks of [0, 3, 7, 8, 9, 63, 64, 65, 123, 124, 125, 127, 128, 129, 257, input.length / 16]) {
      const bytes = blocks * 16;
      memory.set(input.subarray(0, bytes), src);
      memory.fill(0xa5, dst - 1, dst + bytes + 1);
      assert.equal(api[name](dst, src, 0, blocks), count(expected.subarray(0, bytes)), `${path} ${name} ${blocks}`);
      refresh();
      assert.deepEqual(memory.subarray(dst, dst + bytes), expected.subarray(0, bytes));
      assert.equal(memory[dst - 1], 0xa5);
      assert.equal(memory[dst + bytes], 0xa5);
    }
    // Dense batches detect byte-bin overflow on either polarity.
    for (const value of [always, never]) {
      for (let i = 0; i < 16 * 373; i += width) write(memory, src + i, width, value);
      const hits = value === always ? 16 * 373 / width : 0;
      assert.equal(api[name](dst, src, 0, 373), hits, `${path} ${name} dense ${value}`);
      refresh();
    }
    for (const shift of [-3, 0, 3]) {
      const region = Buffer.alloc(512, 0xa5);
      input.copy(region, 8, 0, 16 * 19);
      memory.set(region, base);
      for (let start = 8; start < 8 + 16 * 19; start += 16) {
        const vector = Buffer.alloc(16);
        for (let i = 0; i < 16; i += width) write(vector, i, width, render(read(region, start + i, width)));
        vector.copy(region, start + shift);
      }
      assert.equal(api[name](base + 8 + shift, base + 8, 0, 19),
        count(region.subarray(8 + shift, 8 + shift + 16 * 19)));
      refresh();
      assert.deepEqual(memory.subarray(base, base + region.length), region);
    }
    for (const sourceTrap of [true, false]) {
      api.memory.grow(1);
      refresh();
      const end = memory.length;
      const [read, write] = sourceTrap ? [end - 16, dst] : [src, end - 16];
      memory.set(input.subarray(0, 16), read);
      memory.fill(0xa5, write - 1, write + 16);
      assert.throws(() => api[name](write, read, 0, 9), WebAssembly.RuntimeError);
      refresh();
      assert.deepEqual(memory.subarray(write, write + 16), expected.subarray(0, 16));
      assert.equal(memory[write - 1], 0xa5);
    }
  }
  console.log(`${path} matched rendered bytes and meter counts, including dense batches, overlap, and traps`);
}
