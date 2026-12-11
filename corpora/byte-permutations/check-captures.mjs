import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  return api;
}));
assert.ok(variants.length >= 3);

const reference = Uint8Array.from({ length: 65536 }, (_, i) => (i * 37 + (i >> 5)) & 255);
function run(api) {
  const end = api.memory.buffer.byteLength;
  const start = end - 65536;
  const bytes = new Uint8Array(api.memory.buffer, start);
  const results = [];
  for (const distance of [-9, -1, 0, 1, 7, 16, 65]) {
    bytes.set(reference);
    const src = 71, dst = src + distance;
    const original = bytes.slice(src, src + 16);
    api.swap32(start + dst, start + src);
    assert.deepEqual(bytes.slice(dst, dst + 16), original.map((_, i) => original[i ^ 3]));
    results.push(api.lastHigh(), api.lastLaneHigh());

    bytes.set(reference);
    api.twoInputs(start + dst, start + src, start + src + 21);
    const source = Uint8Array.from([...original, ...reference.slice(src + 21, src + 37)]);
    assert.deepEqual(Array.from(bytes.slice(dst, dst + 16)),
      [31, 30, 29, 28, 27, 26, 25, 24, 7, 6, 5, 4, 19, 18, 17, 16].map(i => source[i]));
    results.push(api.lastHigh(), api.lastLaneHigh());

    bytes.set(reference);
    api.writeBetween(start + dst, start + src);
    assert.deepEqual(bytes.slice(dst, dst + 16), original.slice().reverse());
    results.push(api.lastHigh(), api.lastLaneHigh());

    bytes.set(reference);
    api.escape(start + dst, start + src);
    bytes.fill(0, src, src + 16);
    api.recall(start + 1024);
    assert.deepEqual(bytes.slice(1024, 1040), original);
  }
  for (const [op, args] of [
    ["swap32", [start + 130, end - 8]],
    ["swap32", [end - 8, start + 132]],
    ["twoInputs", [start + 131, start + 73, end - 8]],
    ["twoInputs", [end - 8, start + 73, start + 21]],
  ]) {
    bytes.set(reference);
    assert.throws(() => api[op](...args), WebAssembly.RuntimeError);
    assert.deepEqual(bytes, reference, `partial write in ${op}`);
    results.push(api.lastHigh());
  }
  return results;
}
const expected = run(variants[0]);
for (const api of variants.slice(1)) assert.deepEqual(run(api), expected);
console.log("Captured words preserved overlapping stores, escaped values, and high words after traps.");
