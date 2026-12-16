import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const profiles = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.__pin(api.__new(128, 1));
  return { api, base, view: new DataView(api.memory.buffer) };
}));
assert.ok(profiles.length > 1);
for (const [kernel, width, center] of [
  ["calibratedMagnitude", 32, 0x40000000n],
  ["calibratedSensor", 32, 0x3f000000n],
  ["calibratedDistance64", 64, 0x3ff3333333333336n],
]) {
  const span = width / 8;
  const sign = 1n << BigInt(width - 1);
  const inf = width === 32 ? 0x7f800000n : 0x7ff0000000000000n;
  const values = [0n, sign, 1n, sign | 1n, inf, sign | inf, inf + 1n, inf - 1n, sign | (inf - 1n),
    ...Array.from({ length: 25 }, (_, i) => center + BigInt(i - 12))];
  for (const bits of values) {
    const results = profiles.map(({ api, base, view }) => {
      for (let lane = 0; lane < 16; lane += span) {
        const value = lane % (2 * span) ? bits ^ sign : bits;
        if (width === 32) view.setUint32(base + 16 + lane, Number(value), true);
        else view.setBigUint64(base + 16 + lane, value, true);
        view.setUint32(base + 32 + lane, 0, true);
      }
      api[kernel](base, base + 16, base + 32, 1);
      return new Uint8Array(api.memory.buffer, base, 16).slice();
    });
    for (const actual of results.slice(1))
      assert.deepEqual(actual, results[0], `${kernel} edge 0x${bits.toString(16)}`);
  }
}
console.log("The handwritten and automatic gates match stock Wasm around all three measured thresholds.");
