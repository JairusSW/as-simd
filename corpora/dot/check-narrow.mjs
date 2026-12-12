import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const length = 1 << 18;
const limits = [-0x80000000, -65536, -32769, -32768, -32767, -1, 0, 1, 32766, 32767, 32768, 65534, 65535, 65536, 0x7fffffff];
const signed = value => Math.min(32767, Math.max(-32768, value));
const q15 = value => signed(((((value << 16) >> 16) + (value >> 16)) * 16384 + 16384) >> 15);
const kernels = {
  clipPcm: signed,
  clipColor: value => Math.min(65535, Math.max(0, value)),
  pcmShift16: value => value >> 16,
  stereoRound: q15,
};
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(13) * 65536;
  const a = base + 1;
  const b = base + length + 3;
  const dst = base + length * 2 + 5;
  const view = new DataView(api.memory.buffer);
  for (let offset = 0; offset < length; offset += 4) {
    const lane = offset >>> 2;
    view.setInt32(a + offset, lane % 2 ? limits[(lane >>> 1) % limits.length] : Math.imul(lane, 741103597), true);
    view.setInt32(b + offset, ((lane & 0xffff) << 16) | ((lane ^ 0x8000) & 0xffff), true);
  }
  for (const [kernel, oracle] of Object.entries(kernels)) {
    api[kernel](dst, a, b, length / 16);
    for (let offset = 0; offset < length; offset += 16) {
      for (const [index, input] of [a, b].entries()) for (let lane = 0; lane < 4; lane++) {
        const value = view.getInt32(input + offset + lane * 4, true);
        assert.equal(view.getUint16(dst + offset + (index * 4 + lane) * 2, true),
          oracle(value) & 0xffff, `${kernel} at ${offset}/${index}/${lane}`);
      }
    }
  }
}
console.log("Packed narrowing matched signed and unsigned scalar saturation and the rounded audio mix.");
