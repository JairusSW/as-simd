import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [fixture, ...paths] = process.argv.slice(2);
const special = readFileSync(fixture);
const extent = 131072;
const modules = await Promise.all(paths.map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return { api, path, base: api.__pin(api.__new(extent, 1)) };
}));
assert.ok(modules.length > 1);

function fill(bytes, src, length, rare, float) {
  bytes.fill(0x69);
  const available = Math.min(length, bytes.length - src);
  if (rare) {
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i + 4 <= available; i += 4) data.setFloat32(src + i, float, true);
  } else {
    for (let i = 0; i < available; i += special.length)
      bytes.set(special.subarray(0, available - i), src + i);
  }
}

function nearest(value) {
  const floor = Math.floor(value);
  const delta = value - floor;
  return floor + Number(delta > 0.5 || delta === 0.5 && floor % 2 !== 0);
}

for (const [name, stride, width, scale, lower, upper] of [
  ["pcmWordMeter", 2, 2, 32768, -32768, 32767], ["lumaWordMeter", 4, 1, 255, 0, 255],
]) {
  for (const groups of [0, 1, 7, 8, 9, 63, 64, 65, 127, 128, 129, 511]) {
    for (const [dst, src, dense, value] of [
      [61501, 13], [5, 13], [13, 13], [21, 13], [61501, 13, true, 2], [61501, 13, true, -2],
    ]) {
      const count = groups * stride + stride - 1;
      const outcomes = modules.map(({ api, base }) => {
        const input = new Uint8Array(api.memory.buffer, base, extent);
        fill(input, src, groups * stride * 16, dense, value);
        const hits = api[name](base + dst, base + src, 0, count);
        return [hits, new Uint8Array(api.memory.buffer, base, extent).slice()];
      });
      for (const [i, result] of outcomes.slice(1).entries())
        assert.deepEqual(result, outcomes[0], `${modules[i + 1].path} ${name} ${dst}/${src}, groups ${groups}`);
      if (dst !== 61501) continue;
      const result = new DataView(outcomes[0][1].buffer);
      let hits = 0;
      for (let i = 0; i < groups * 16 / width; ++i) {
        const input = Math.fround((dense ? value : special.readFloatLE((i * 4) % special.length)) * scale);
        const expected = Number.isNaN(input) ? 0 : nearest(Math.max(lower, Math.min(upper, input)));
        const actual = width === 1 ? result.getUint8(dst + i) : result.getInt16(dst + i * 2, true);
        assert.equal(actual, expected);
        hits += Number(width === 1 ? expected === 255 : Math.abs(expected) >= 32767);
      }
      assert.equal(outcomes[0][0], hits);
    }
  }
  // The optimized path and stock SIMD do not allocate here, so linear
  // memory's final byte gives a stable trap boundary.
  for (const [dst, src] of [[61003, extent - 1024 + 1], [extent - 256 + 1, 13]]) {
    const outcomes = [modules[0], modules.at(-1)].map(({ api }) => {
      api.memory.grow(2);
      const base = api.memory.buffer.byteLength - extent;
      const bytes = new Uint8Array(api.memory.buffer, base, extent);
      fill(bytes, src, 2048, false);
      assert.throws(() => api[name](base + dst, base + src, 0, 64), WebAssembly.RuntimeError);
      return bytes.slice();
    });
    assert.deepEqual(outcomes[1], outcomes[0], name + " writes before trap");
  }
}
console.log("Packed word meters match quantization and counts, including full bins, overlap, and partial traps.");
