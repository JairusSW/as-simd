import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(1 << 17);
for (let i = 0; i < input.length / 2; i++) input.writeUInt16LE((i * 40503) & 0xffff, 2 * i);
writeFileSync(fixture, input);

const cases = [
  ["exposureBias", 1, [16, 32, 12], true],
  ["blackLevel", 1, [24, -32, 12, -4], false],
  ["pcmOffset", 2, [-20000, -12000, -7000], false],
  ["pcmDcRecovery", 2, [6000, -16000, 12000, -2000], true],
];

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
  for (const [name, width, offsets, separate] of cases) {
    const low = width === 1 ? 0 : -32768, high = width === 1 ? 255 : 32767;
    const clip = (value, bias) => Math.min(high, Math.max(low, value + bias));
    const read = (buffer, index) => width === 1 ? buffer[index] : buffer.readInt16LE(index);
    const write = (buffer, index, value) => {
      if (width === 1) buffer[index] = value;
      else buffer.writeInt16LE(value, index);
    };
    const expected = Buffer.alloc(input.length);
    for (let i = 0; i < input.length; i += width) write(expected, i, offsets.reduce(clip, read(input, i)));
    for (const blocks of [0, 1, 3, 7, 8, 9, 63, 64, 65, 131, input.length / 16]) {
      const bytes = blocks * 16;
      memory.set(input.subarray(0, bytes), src);
      memory.fill(0xa5, dst - 1, dst + bytes + 1);
      api[name](dst, src, 0, blocks);
      refresh();
      assert.deepEqual(memory.subarray(dst, dst + bytes), expected.subarray(0, bytes), `${path} ${name} ${blocks}`);
      assert.equal(memory[dst - 1], 0xa5);
      assert.equal(memory[dst + bytes], 0xa5);
    }
    for (const shift of [-3, 0, 3]) {
      const region = Buffer.alloc(512, 0xa5);
      input.copy(region, 8, 0, 16 * 19);
      memory.set(region, base);
      for (const [stage, biases] of (separate ? offsets.map(value => [value]) : [offsets]).entries()) {
        const start = stage ? 8 + shift : 8;
        for (let offset = 0; offset < 16 * 19; offset += 16) {
          const vector = Buffer.alloc(16);
          for (let lane = 0; lane < 16; lane += width)
            write(vector, lane, biases.reduce(clip, read(region, start + offset + lane)));
          vector.copy(region, 8 + shift + offset);
        }
      }
      api[name](base + 8 + shift, base + 8, 0, 19);
      refresh();
      assert.deepEqual(memory.subarray(base, base + region.length), region, `${name} overlap ${shift}`);
    }
    for (const sourceTrap of [true, false]) {
      // Place the edge outside the managed heap. The allocator can use
      // metadata near the end of its current pages.
      api.memory.grow(1);
      refresh();
      const end = memory.length;
      const [from, to] = sourceTrap ? [end - 16, dst] : [src, end - 16];
      input.copy(memory, from, 0, 16);
      memory.fill(0xa5, to - 1, to + 16);
      assert.throws(() => api[name](to, from, 0, 9), WebAssembly.RuntimeError);
      refresh();
      for (let lane = 0; lane < 16; lane += width) {
        const expectedLane = separate ? clip(read(input, lane), offsets[0]) : read(expected, lane);
        assert.equal(read(memory, to + lane), expectedLane, `${path} ${name} trap prefix at ${to + lane}`);
      }
      assert.equal(memory[to - 1], 0xa5);
    }
  }
  console.log(`${path} matched all lane encodings, overlap, and trap prefixes`);
}
