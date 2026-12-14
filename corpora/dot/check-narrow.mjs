import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const length = 1 << 18;
const limits = [-0x80000000, -65536, -32769, -32768, -32767, -1, 0, 1, 32766, 32767, 32768, 65534, 65535, 65536, 0x7fffffff];
const signed = value => Math.min(32767, Math.max(-32768, value));
const q15 = value => signed(((((value << 16) >> 16) + (value >> 16)) * 16384 + 16384) >> 15);
const fallback = {
  clipPcm: signed,
  clipColor: value => Math.min(65535, Math.max(0, value)),
  pcmShift16: value => value >> 16,
  stereoRound: q15,
};
const native = {
  pcmShift16: [4, fallback.pcmShift16],
  stereoRound: [4, q15],
  stereoFloor: [4, value => (((value << 16) >> 16) + (value >> 16)) >> 1],
  luma16To8: [2, value => (value & 0xffff) >>> 9],
  pcmEnvelope: [2, value => Math.max(0, value >> 8)],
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
  const kernels = api.stereoFloor ? native :
    Object.fromEntries(Object.entries(fallback).map(([kernel, oracle]) => [kernel, [4, oracle]]));
  for (const [kernel, [bytes, oracle]] of Object.entries(kernels)) {
    api[kernel](dst, a, b, length / 16);
    const lanes = 16 / bytes;
    for (let offset = 0; offset < length; offset += 16) {
      for (const [index, input] of [a, b].entries()) for (let lane = 0; lane < lanes; lane++) {
        const src = input + offset + lane * bytes;
        const out = dst + offset + (index * lanes + lane) * (bytes >> 1);
        const value = bytes === 4 ? view.getInt32(src, true) : view.getInt16(src, true);
        const got = bytes === 4 ? view.getUint16(out, true) : view.getUint8(out);
        assert.equal(got, oracle(value) & (bytes === 4 ? 0xffff : 0xff), `${kernel} at ${offset}/${index}/${lane}`);
      }
    }
    if (api.stereoFloor) {
      const memory = new Uint8Array(api.memory.buffer);
      const end = memory.length;
      memory.fill(0x91, end - 16);
      api[kernel](dst, a, end - 16, 1);
      const first = memory.slice(dst, dst + 16);
      memory.fill(0xd5, dst, dst + 32);
      assert.throws(() => api[kernel](dst, a, end - 16, 2), WebAssembly.RuntimeError);
      assert.deepEqual(memory.slice(dst, dst + 16), first);
      assert.ok(memory.slice(dst + 16, dst + 32).every(byte => byte === 0xd5));

      api[kernel](dst, a, b, 1);
      const last = memory.slice(dst, dst + 16);
      memory.fill(0xbe, end - 31);
      assert.throws(() => api[kernel](end - 31, a, b, 2), WebAssembly.RuntimeError);
      assert.deepEqual(memory.slice(end - 31, end - 15), last);
      assert.ok(memory.slice(end - 15).every(byte => byte === 0xbe));
    }
  }
}
console.log("Packed narrowing matched signed and unsigned scalar saturation and the rounded audio mix.");
