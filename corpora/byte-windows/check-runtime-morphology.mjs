import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
const rectangular = paths[0] === "--rectangles";
if (rectangular) paths.shift();
const apis = await Promise.all(paths.map(async path => {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  return instance.exports;
}));
const kernels = rectangular ? [
  ["dilateMask5x3", 5, false, 3],
  ["erodeMask5x5", 5, true, 5],
  ["dilateMask9x3", 9, false, 3],
] : [
  ["dilateRuntime3", 3, false],
  ["erodeSignedRuntime5", 5, true],
  ["dilateRuntime9", 9, false],
];
const signedByte = value => (value << 24) >> 24;
const fixture = new Uint8Array(4096);
let state = 0x78219a;
for (let offset = 0; offset < fixture.length; ++offset) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  fixture[offset] = state;
}

function reference(bytes, dst, src, bound, blocks, taps, signed, rows) {
  const cutoff = signed ? signedByte(bound) : bound & 255;
  for (let block = 0; block < blocks; ++block) {
    const next = new Uint8Array(16);
    for (let lane = 0; lane < 16; ++lane) {
      let keep = signed;
      for (let row = 0; row < rows; ++row) {
        for (let tap = 0; tap < taps; ++tap) {
          const value = bytes[src + row * 256 + block * 16 + lane + tap];
          keep = signed ? keep && signedByte(value) >= cutoff : keep || value > cutoff;
        }
      }
      next[lane] = keep ? 255 : 0;
    }
    bytes.set(next, dst + block * 16);
  }
}
for (const [name, taps, signed, rows = 1] of kernels) {
  for (let bound = 0; bound < 256; ++bound) {
    const src = 128 + (bound & 1);
    const destinations = [src - 1, src, src + 1, (rectangular ? 2048 : 1024) + (bound & 1)];
    if (rectangular) destinations.push(src + 257);
    for (const dst of destinations) {
      for (const count of [0, 1, 7, 8, 17, 33]) {
        const expected = fixture.slice();
        reference(expected, dst, src, bound, count, taps, signed, rows);
        for (const api of apis) {
          const base = api.memory.buffer.byteLength - fixture.length;
          const view = new Uint8Array(api.memory.buffer, base, fixture.length);
          view.set(fixture);
          api[name](base + dst, base + src, bound - 256, count);
          assert.ok(Buffer.from(view).equals(Buffer.from(expected)), `${name}/${bound}/${dst}/${count}`);
        }
      }
    }
  }

  const blocks = 17;
  for (const limit of ["input", "output"]) {
    const full = blocks * 16 + (limit === "input" ? (rows - 1) * 256 + taps - 1 : 0);
    for (const missing of [0, 1, 9]) {
      const nearEnd = fixture.length - full + missing;
      const dst = limit === "output" ? nearEnd : 0;
      const src = limit === "input" ? nearEnd : 0;
      for (const cutoff of signed ? [193, 128] : [193]) {
        const outcomes = apis.map(api => {
          const base = api.memory.buffer.byteLength - fixture.length;
          const view = new Uint8Array(api.memory.buffer, base, fixture.length);
          view.set(fixture);
          let trapped = false;
          try {
            api[name](base + dst, base + src, cutoff, blocks);
          } catch (error) {
            assert.ok(error instanceof WebAssembly.RuntimeError);
            trapped = true;
          }
          return { trapped, bytes: view.slice() };
        });
        assert.equal(outcomes[0].trapped, missing !== 0);
        for (const result of outcomes.slice(1))
          assert.deepEqual(result, outcomes[0], `${name}/${limit}/${missing}/${cutoff}`);
      }
    }
  }
}
console.log("Runtime thresholds matched all 256 byte cutoffs, aliasing, tails, and trapping prefixes.");
