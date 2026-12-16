import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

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
for (const file of files.filter(file => /\/(?:roll[14]|packed-roll)\.wasm$/.test(file))) {
  const module = b.readBinary(readFileSync(file));
  for (const [name] of kernels) {
    const symbol = b.getExportInfo(module.getExport(name)).value;
    const { body } = b.getFunctionInfo(module.getFunction(symbol));
    const code = b.emitText(body);
    assert.match(code, /\(memory\.size(?:\s|\))/, file + " " + name + " rolling guard");
    if (file.endsWith("/packed-roll.wasm"))
      assert.match(code, name === "openHeightMask" ? /\(i64\.store\b/ :
        /\((?:i32\.store|i64\.store32|i64\.store)\b/, file + " " + name + " packed write");
  }
  module.dispose();
}
function blockMask(load, position, bytes, stride, ops, cutoff) {
  let mask = 0;
  for (let lane = 0; lane < 16 / bytes; ++lane) {
    const offset = position + lane * bytes;
    const stage = start => ops[0](load(start), load(start + stride), load(start + 2 * stride));
    const value = ops.length === 1 ? stage(offset) :
      ops[1](stage(offset), stage(offset + stride), stage(offset + 2 * stride));
    if (cutoff(value)) mask |= 1 << lane;
  }
  return mask;
}
let seed = 0x5d07;
for (const [name, bytes, stride, tail, ops, cutoff] of kernels) {
  for (const blocks of [0, 1, 2, 4, 5, 7, 8, 9, 33, 257]) {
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
      expected.push(blockMask(load, block * 16, bytes, stride, ops, cutoff));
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
  const blocks = 9;
  const inputLength = blocks * 16 + tail;
  const src = 11;
  const buffer = Uint8Array.from({ length: src + inputLength + 2 * blocks }, () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed >>> 24;
  });
  for (const dst of [src - 1, src, src + 1, src + 15, src + 16, src + 63, src + inputLength]) {
    const expected = buffer.slice();
    const data = new DataView(expected.buffer);
    const load = offset => bytes === 1 ? data.getUint8(offset) : data.getInt16(offset, true);
    for (let block = 0; block < blocks; ++block) {
      data.setUint16(dst + 2 * block, blockMask(load, src + block * 16, bytes, stride, ops, cutoff), true);
    }
    for (const { api, file } of profiles) {
      const base = api.memory.buffer.byteLength - 65536;
      const view = new Uint8Array(api.memory.buffer, base, buffer.length);
      view.set(buffer);
      api[name](base + dst, base + src, 0, blocks);
      assert.deepEqual(view, expected, file + " " + name + " overlap " + (dst - src));
    }
  }
}
console.log("Stencil masks matched the scalar oracle, overlapping updates, exact read limits, and writes preceding a trap.");
