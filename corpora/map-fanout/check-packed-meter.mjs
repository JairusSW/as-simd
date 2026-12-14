import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [fixture, ...paths] = process.argv.slice(2);
const seed = readFileSync(fixture);
const instance = await Promise.all(paths.map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(2);
  return api;
}));
assert.ok(instance.length > 1);
const extent = 131072;
function run(api, name, dst, src, count) {
  const base = api.memory.buffer.byteLength - extent;
  const bytes = new Uint8Array(api.memory.buffer, base, extent);
  bytes.fill(0x5d);
  const available = Math.min(count * 16, extent - src);
  for (let offset = 0; offset < available; offset += seed.length)
    bytes.set(seed.subarray(0, available - offset), src + offset);
  try {
    return [api[name](base + dst, base + src, 0, count), bytes.slice()];
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    return [undefined, bytes.slice()];
  }
}
function nearest(value) {
  const integer = Math.floor(value);
  const fraction = value - integer;
  return integer + Number(fraction > 0.5 || fraction === 0.5 && integer % 2 !== 0);
}
for (const [name, stride, scale, lane, lower, upper] of [
  ["pcmMeter", 2, 32768, 2, -32768, 32767], ["lumaMeter", 4, 255, 1, 0, 255],
]) {
  for (const count of [0, 1, 3, 16, 17, 31, 32, 47, 508, 512, 516, 1025, 2049]) {
    const groups = Math.floor(count / stride);
    for (const [dst, src] of [
      [61003, 13], [5, 13], [13, 13], [21, 13], [extent - groups * 16 + 1, 13],
      [61003, extent - groups * 16 * stride + 1],
    ]) {
      const [control, ...results] = instance.map(api => run(api, name, dst, src, count));
      for (const [i, result] of results.entries())
        assert.deepEqual(result, control, `${paths[i + 1]} ${name} ${dst} ${src} ${count}`);
      if (dst !== 61003 || src !== 13) continue;
      const [summary, output] = control;
      const view = new DataView(output.buffer);
      let measure = 0, hits = 0;
      for (let i = 0; i < groups * 16 / lane; ++i) {
        const value = Math.fround(seed.readFloatLE((i * 4) % seed.length) * scale);
        const expected = Number.isNaN(value) ? 0 : nearest(Math.max(lower, Math.min(upper, value)));
        const actual = lane === 1 ? view.getUint8(dst + i) : view.getInt16(dst + i * 2, true);
        assert.equal(actual, expected, `${name} lane ${i}`);
        if (lane === 2) {
          measure = Math.max(measure, Math.abs(expected));
          hits += Number(Math.abs(expected) >= 32767);
        } else {
          measure = (measure + expected) >>> 0;
          hits += Number(expected === 255);
        }
      }
      assert.equal(summary, (BigInt(hits) << 32n) | BigInt(measure));
    }
  }
}
console.log("Packed meters match the output and statistic oracle, including dense tails, overlap, and traps.");
