import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const directory = process.argv[2] ?? "build/delta-count/v8";
const variants = [];
const profiles = ["plain", "control", "hand", "ordered", "staged"];
if (process.env.AS_SIMD_DELTA_MIXED === "1") profiles.push("staged8", "mixed", "mixed8", "extract");
if (process.env.AS_SIMD_DELTA_PACKED === "1") profiles.push("staged8", "narrow", "narrow8", "narrow-gp8");
for (const name of profiles) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(
    readFileSync(join(directory, name + ".wasm")), { env: { abort() { throw Error("AssemblyScript abort"); } } });
  const base = api.memory.grow(1) * 65536;
  variants.push({ name, api, base, bytes: new Uint8Array(api.memory.buffer, base, 65536) });
}
const limit = 65536;
function oracle(memory, dst, left, right, count) {
  let changed = 0;
  for (let i = 0; i < count; ++i) {
    const offset = i * 16;
    if (Math.max(dst, left, right) + offset + 16 > memory.length) return null;
    const delta = new Uint8Array(16);
    for (let j = 0; j < 16; ++j) delta[j] = memory[left + offset + j] ^ memory[right + offset + j];
    changed += +delta.some(byte => byte !== 0);
    memory.set(delta, dst + offset);
  }
  return changed;
}

for (const [dst, left, right] of [
  [1511, 1, 745], [1, 1, 745], [745, 1, 745],
  [8, 1, 745], [1, 4, 745], [738, 1, 745], [750, 1, 745], [30, 1, 1],
  [limit - 32, 1, 745], [1511, limit - 34, 745], [1511, 1, limit - 18],
  [limit - 8, 1, 745],
]) {
  for (const count of [0, 1, 3, 4, 5, 7, 8, 9, 15, 16, 17, 33]) {
    const input = Uint8Array.from({ length: limit }, (_, i) => (i ^ (i >>> 3)) * 101);
    for (let record = 0; record < count; ++record) {
      if (record % 3 !== 1 || Math.max(left, right) + 16 * (record + 1) > limit) continue;
      input.copyWithin(right + record * 16, left + record * 16, left + (record + 1) * 16);
    }
    const expected = input.slice();
    const countChanged = oracle(expected, dst, left, right, count);
    for (const [kernel, same] of [["deltaMatched", true], ["deltaChanged", false]]) {
      const want = same ? count - countChanged : countChanged;
      for (const { name, api, base, bytes } of variants) {
        bytes.set(input);
        const call = () => api[kernel](base + dst, base + left, base + right, count);
        const context = [name, kernel, dst, left, right, count].join("/");
        if (countChanged === null) assert.throws(call, WebAssembly.RuntimeError, context);
        else assert.equal(call(), want, context);
        assert.deepEqual(bytes, expected, context + " writes");
      }
    }
  }
}
// A sign bit and a low bit are both nonzero after signed narrowing.
// Exercise every bit position in every slot of the eight-record group.
for (let bit = 0; bit < 8 * 128; ++bit) {
  const left = 1, right = 257, dst = 513;
  for (const { name, api, base, bytes } of variants) {
    for (const [kernel, expected] of [["deltaMatched", 7], ["deltaChanged", 1]]) {
      bytes.fill(0, 0, dst + 128);
      bytes[right + (bit >> 3)] = 1 << (bit & 7);
      assert.equal(api[kernel](base + dst, base + left, base + right, 8), expected, `${name}/${kernel}/${bit}`);
      assert.deepEqual(bytes.subarray(dst, dst + 128), bytes.subarray(right, right + 128));
    }
  }
}
console.log("Delta counts and bytes matched with unaligned inputs, overlapping stores, tails, and partial-write traps.");
