import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [fixture, ...args] = process.argv.slice(2);
const monitor = args[0] === "--monitor";
const paths = monitor ? args.slice(1) : args;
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
function run(api, name, dst, src, count, hashes) {
  const base = api.memory.buffer.byteLength - extent;
  const bytes = new Uint8Array(api.memory.buffer, base, extent);
  bytes.fill(0x5d);
  const available = Math.min(count * 16, extent - src);
  for (let offset = 0; offset < available; offset += seed.length)
    bytes.set(seed.subarray(0, available - offset), src + offset);
  try {
    const call = [base + dst, ...(monitor ? [base + hashes] : []), base + src, 0, count];
    return [api[name](...call), bytes.slice()];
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
  [monitor ? "pcmMonitor" : "pcmMeter", 2, 32768, 2, -32768, 32767],
  [monitor ? "lumaMonitor" : "lumaMeter", 4, 255, 1, 0, 255],
]) {
  for (const count of [0, 1, 3, 16, 17, 31, 32, 47, 508, 512, 516, 1025, 2049]) {
    const groups = Math.floor(count / stride);
    const cases = [
      [61003, 13], [5, 13], [13, 13], [21, 13], [extent - groups * 16 + 1, 13],
      [61003, extent - groups * 16 * stride + 1],
    ];
    if (monitor) cases.push([61003, 13, 15], [61003, 13, 61007], [61003, 13, extent - groups * 16 + 1]);
    for (const [dst, src, hashes = 92009] of cases) {
      const [control, ...results] = instance.map(api => run(api, name, dst, src, count, hashes));
      for (const [i, result] of results.entries())
        assert.deepEqual(result, control, `${paths[i + 1]} ${name} ${dst}/${hashes}/${src} count ${count}`);
      if (dst !== 61003 || src !== 13 || hashes !== 92009) continue;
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
      if (monitor) for (let offset = 0; offset < groups * 16; offset += 8) {
        const word = view.getBigUint64(dst + offset, true);
        const first = BigInt.asUintN(64, (word ^ (word >> 33n)) * 0xff51afd7ed558ccdn);
        const second = BigInt.asUintN(64, (first ^ (first >> 33n)) * 0xc4ceb9fe1a85ec53n);
        assert.equal(view.getBigUint64(hashes + offset, true), second ^ (second >> 33n));
      }
    }
  }
}
console.log(monitor ? "Packed monitors match output, fingerprints, and statistics, including overlap and traps."
  : "Packed meters match the output and statistic oracle, including dense tails, overlap, and traps.");
