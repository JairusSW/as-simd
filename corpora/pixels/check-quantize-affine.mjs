import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [fixture, ...modules] = process.argv.slice(2);
const input = Buffer.alloc(65536);
let random = 0x4e6a7629;
function next() {
  random ^= random << 13;
  random ^= random >>> 17;
  random ^= random << 5;
  return random >>> 0;
}
for (let i = 0; i < input.length; i += 4) input.writeFloatLE(next() / 0x100000000 * 2.5 - 1.25, i);
const special = Buffer.from(input);
const edges = [
  0, 0x80000000, 1, 0x80000001, 0x7f800000, 0xff800000, 0x7f800001, 0xffc81234,
  0x3f7fffff, 0x3f800000, 0x3f800001, 0xbf7fffff, 0xbf800000, 0xbf800001,
];
for (let i = 0; i < special.length / 4; ++i) {
  if (i < edges.length) special.writeUInt32LE(edges[i], 4 * i);
  else if (i < edges.length + 255) special.writeFloatLE((i - edges.length + 0.75) / 256, 4 * i);
  else if (i % 2 === 0) special.writeUInt32LE(next(), 4 * i);
}
special.copy(input, 0, 0, 16 * 4);
writeFileSync(fixture, input);

const f32 = Math.fround;
function nearestEven(x) {
  const floor = Math.floor(x), remainder = x - floor;
  return floor + Number(remainder > 0.5 || remainder === 0.5 && (floor & 1) !== 0);
}
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const cases = [
  ["lumaAffine", 1, 16, "writeUInt8", x => clamp(nearestEven(f32(f32(clamp(x, 0, 1) * 256) - 0.25)), 0, 255)],
  ["depthAffine", 2, 8, "writeUInt16LE", x => Math.trunc(f32(65535 - f32(clamp(x, 0, 1) * 65535)))],
  ["audioAffine", 2, 8, "writeInt16LE", x => clamp(nearestEven(f32(clamp(x, -1, 1) * 32768)), -32768, 32767)],
];
for (const path of modules) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(8);
  const base = api.__pin(api.__new(special.length * 2 + 32, 1));
  const memory = () => Buffer.from(api.memory.buffer);
  for (const [name, width, group, write, convert] of cases) {
    const evaluate = (image, offset, length) => {
      const result = Buffer.alloc(length * width);
      for (let i = 0; i < length; ++i)
        result[write](convert(image.readFloatLE(offset + i * 4)) || 0, i * width);
      return result;
    };
    const src = base + 3, dst = src + special.length + 2;
    memory().set(special, src);
    api[name](dst, src, 0, special.length / 16);
    const expected = evaluate(special, 0, special.length / 4);
    assert.deepEqual(memory().subarray(dst, dst + expected.length), expected, `${path} ${name}`);
    for (const shift of [-3, 0, 3]) {
      const image = Buffer.from(special.subarray(0, 256));
      memory().set(image, src);
      for (let at = 0; at < group * 3; at += group)
        evaluate(image, 8 + at * 4, group).copy(image, 8 + shift + at * width);
      api[name](src + 8 + shift, src + 8, 0, group * 3 / 4);
      assert.deepEqual(memory().subarray(src, src + image.length), image, `${path} ${name} overlap ${shift}`);
    }
    const end = memory().length;
    memory().set(special.subarray(0, group * 4), end - group * 4);
    memory().fill(0xa5, dst, dst + 32);
    assert.throws(() => api[name](dst, end - group * 4, 0, group / 2), WebAssembly.RuntimeError);
    assert.deepEqual(memory().subarray(dst, dst + 16), expected.subarray(0, 16));
    assert.deepEqual(memory().subarray(dst + 16, dst + 32), Buffer.alloc(16, 0xa5));
  }
  console.log(`${path} matched affine quantization, overlap, and traps`);
}
