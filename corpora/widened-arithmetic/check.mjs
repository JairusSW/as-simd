import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const kernels = {
  pcmGains: (view, a, b, dst) => {
    for (const [i, gain] of [-32768, -17, 257, 32767].entries())
      view.setInt32(dst + i * 4, gain * view.getInt16(a + i * 2, true), true);
  },
  phaseScale: (view, a, b, dst) => {
    for (let i = 0; i < 2; i++)
      view.setBigUint64(dst + i * 8, BigInt(view.getUint32(a + 8 + i * 4, true)) * 0xffffffffn, true);
  },
  coordinateScale: (view, a, b, dst) => {
    for (let i = 0; i < 2; i++)
      view.setBigInt64(dst + i * 8, BigInt(view.getInt32(a + i * 4, true)) * BigInt(view.getInt32(b, true)), true);
  },
  sequenceScale: (view, a, b, dst) => {
    for (let i = 0; i < 2; i++)
      view.setBigUint64(dst + i * 8, BigInt(view.getUint32(a + i * 4, true)) * 0x100000001n, true);
  },
  pcmProducts: (view, a, b, dst) => {
    for (let i = 0; i < 4; i++)
      view.setInt32(dst + i * 4, view.getInt16(a + i * 2, true) * view.getInt16(b + i * 2, true), true);
  },
  phaseProducts: (view, a, b, dst) => {
    for (let i = 0; i < 2; i++)
      view.setBigUint64(dst + i * 8,
        BigInt(view.getUint32(a + 8 + i * 4, true)) * BigInt(view.getUint32(b + 8 + i * 4, true)), true);
  },
  lumaPairSums: (view, a, b, dst) => {
    for (let i = 0; i < 16; i += 2)
      view.setUint16(dst + i, view.getUint8(a + i) + view.getUint8(a + i + 1), true);
  },
  stereoPairSums: (view, a, b, dst) => {
    for (let i = 0; i < 16; i += 4)
      view.setInt32(dst + i, view.getInt16(a + i, true) + view.getInt16(a + i + 2, true), true);
  },
  stereoProducts: (view, a, b, dst) => {
    for (let i = 0; i < 16; i += 4) {
      view.setInt32(dst + i, view.getInt16(a + i, true) * view.getInt16(b + i, true) +
        view.getInt16(a + i + 2, true) * view.getInt16(b + i + 2, true), true);
    }
  },
  lumaWeightedPairs: (view, a, b, dst) => {
    for (let i = 0; i < 16; i += 4)
      view.setInt32(dst + i, 77 * view.getInt16(a + i, true) + 150 * view.getInt16(a + i + 2, true), true);
  },
  complexPower: (view, a, b, dst) => {
    for (let i = 0; i < 16; i += 4)
      view.setInt32(dst + i, view.getInt16(a + i, true) ** 2 + view.getInt16(a + i + 2, true) ** 2, true);
  },
};
const blocks = 81;
const bytes = blocks * 16;
const source = Buffer.alloc(bytes * 2);
let state = 0x21eaf043;
for (let i = 0; i < source.length; i++) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  source[i] = state >>> 24;
}
source.fill(255, bytes - 16, bytes);
source.fill(255, 2 * bytes - 16);
const edges = [-32768, -32767, -1, 0, 1, 32766, 32767];
for (const span of [0, bytes]) {
  for (let i = 0; i < 8; ++i) source.writeInt16LE(-32768, span + 2 * i);
  for (let i = 0; i < edges.length; ++i) source.writeInt16LE(edges[i], span + 16 + 2 * i);
}
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const a = base + 1, b = a + bytes, dst = b + bytes;
  Buffer.from(api.memory.buffer).set(source, a);
  const exports = Object.keys(api).filter(name => Object.hasOwn(kernels, name));
  assert.ok(exports.length >= 3);
  for (const kernel of exports) {
    const reference = kernels[kernel];
    const expected = Buffer.alloc(bytes);
    const view = new DataView(api.memory.buffer);
    const output = Buffer.from(api.memory.buffer, dst, bytes);
    api[kernel](dst, a, b, blocks);
    expected.set(output);
    for (let offset = 0; offset < bytes; offset += 16) {
      reference(view, a + offset, b + offset, dst + offset);
    }
    assert.deepEqual(output, expected, `${kernel} ${file}`);
  }
}
console.log("Widened arithmetic matches scalar products and adjacent sums.");
