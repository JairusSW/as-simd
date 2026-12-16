import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const profiles = await Promise.all(files.map(async file => {
  const wasm = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  return { api, file };
}));
const kernels = [
  ["openByteMask", 1, 1, 4, [Math.min, Math.max], x => x > 95],
  ["closeChannelMask", 1, 4, 16, [Math.max, Math.min], x => x > 200],
  ["openHeightMask", 2, 2, 8, [Math.min, Math.max], x => x <= -17],
  ["darkNeighborhoodMask", 1, 1, 2, [Math.max], x => x < 32],
];
let seed = 0x5d07;
for (const [name, bytes, stride, tail, ops, cutoff] of kernels) {
  for (const blocks of [0, 1, 2, 7, 33, 257]) {
    const full = blocks * 16 + tail;
    const buffer = new Uint8Array(full);
    for (let i = 0; i < full; ++i) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      buffer[i] = seed >>> 24;
    }
    const input = new DataView(buffer.buffer);
    const load = offset => bytes === 1 ? input.getUint8(offset) : input.getInt16(offset, true);
    const expected = [];
    for (let block = 0; block < blocks; ++block) {
      let mask = 0;
      for (let lane = 0; lane < 16 / bytes; ++lane) {
        const position = block * 16 + lane * bytes;
        const stage = start => ops[0](load(start), load(start + stride), load(start + 2 * stride));
        const value = ops.length === 1 ? stage(position) :
          ops[1](stage(position), stage(position + stride), stage(position + 2 * stride));
        if (cutoff(value)) mask |= 1 << lane;
      }
      expected.push(mask);
    }
    for (const { api, file } of profiles) {
      const view = new DataView(api.memory.buffer);
      const dst = view.byteLength - 65535;
      // Test the exact final readable byte, then truncate the final input.
      for (const missing of blocks ? [0, 1] : [0]) {
        const src = view.byteLength - full + missing;
        new Uint8Array(view.buffer).set(buffer.subarray(0, full - missing), src);
        for (let block = 0; block < blocks; ++block) view.setUint16(dst + 2 * block, 0xbeef, true);
        const run = () => api[name](dst, src, 0, blocks);
        if (missing) assert.throws(run, WebAssembly.RuntimeError, file + " " + name); else run();
        for (let block = 0; block < blocks; ++block) {
          const result = missing && block === blocks - 1 ? 0xbeef : expected[block];
          assert.equal(view.getUint16(dst + 2 * block, true), result, file + " " + name);
        }
      }
    }
  }
}
console.log("Stencil masks matched the scalar oracle, exact read limits, and writes preceding a trap.");
