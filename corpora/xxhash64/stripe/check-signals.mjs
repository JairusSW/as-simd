import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const wrap = value => BigInt.asUintN(64, value);
const rotate = (value, amount) => wrap((value << amount) | (value >> (64n - amount)));
const digest = (a, b) => rotate(a, 19n) ^ b;
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const input = new Uint8Array(api.memory.buffer, base);
  const view = new DataView(input.buffer, base, input.length);
  for (let i = 0; i < input.length; i++) input[i] = (i * 71) ^ (i >>> 3);
  for (const [name, lanes] of [["stereoSampleTag", 2], ["multichannelSampleTag", 6]]) {
    for (const offset of [0, 1, 7, 15]) {
      for (let blocks = 0; blocks <= 129; blocks++) {
        const state = [3n, 5n, 7n, 11n, 13n, 17n].slice(0, lanes);
        for (let at = 0; at + lanes * 8 <= blocks * 16; at += lanes * 8) {
          for (let lane = 0; lane < lanes; lane++) {
            const word = view.getBigUint64(offset + at + 8 * lane, true);
            const sum = wrap(state[lane] + word * 0xc2b2ae3d27d4eb4fn);
            state[lane] = wrap(rotate(sum, 31n) * 0x9e3779b185ebca87n);
          }
        }
        const [a, b, c, d, e, f] = state;
        const expected = lanes === 2 ? digest(a, b) : digest(wrap(digest(a, b) + digest(c, d)), digest(e, f));
        assert.equal(wrap(api[name](base + offset, blocks)), expected, `${file} ${name}, ${offset}/${blocks}`);
      }
    }
    const end = input.length;
    const blocks = lanes / 2;
    assert.doesNotThrow(() => api[name](base + end - lanes * 8, blocks));
    assert.throws(() => api[name](base + end - lanes * 8 + 1, blocks), WebAssembly.RuntimeError);
  }
}
console.log("Stereo and multichannel tags matched independent BigInt arithmetic, including unaligned inputs and traps.");
