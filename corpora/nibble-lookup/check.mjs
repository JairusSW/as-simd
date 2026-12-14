import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const references = {
  hexDigits: byte => "0123456789abcdef".charCodeAt(byte & 15),
  utf8Widths: byte => byte < 128 ? 1 : byte < 192 ? 0 : byte < 224 ? 2 : byte < 240 ? 3 : 4,
  nibblePopcounts: byte => (byte & 15).toString(2).replaceAll("0", "").length,
  paletteIndices: byte => [2, -3, 5, -7, 11, -13, 17, -19, 23, -29, 31, -37, 41, -43, 47, -53][byte] ?? 0,
};
const paths = process.argv.slice(2);
assert.ok(paths.length);
for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  // Reserve output and overlap fixtures from the AssemblyScript allocator.
  // The direct polyfill allocates temporary vectors in the same memory.
  const start = api.__pin(api.__new(8192, 1));
  let heap = new Uint8Array(api.memory.buffer);
  const src = start + 1, dst = start + 301;
  for (const [name, reference] of Object.entries(references)) {
    for (let rotation = 0; rotation < 16; ++rotation) {
      for (let lane = 0; lane < 256; ++lane) heap[src + lane] = (lane + rotation) & 255;
      const expected = Uint8Array.from(heap.subarray(src, src + 256), reference);
      heap.fill(0x7f, dst - 1, dst + 257);
      api[name](dst, src, 0, 16);
      assert.deepEqual(heap.slice(dst, dst + 256), expected, `${path}: ${name}, rotation ${rotation}`);
      assert.equal(heap[dst - 1], 0x7f);
      assert.equal(heap[dst + 256], 0x7f);
      api[name](src, src, 0, 16);
      assert.deepEqual(heap.slice(src, src + 256), expected, `${path}: ${name}, in place`);
    }
    api.memory.grow(1);
    heap = new Uint8Array(api.memory.buffer);
    const last = heap.length - 16;
    heap.fill(0x37, dst, dst + 32);
    heap.fill(3, last);
    assert.throws(() => api[name](dst, last, 0, 2), WebAssembly.RuntimeError);
    assert.deepEqual(heap.slice(dst, dst + 32), Uint8Array.from({ length: 32 }, (_, i) =>
      i < 16 ? reference(3) : 0x37), `${path}: ${name}, writes before trap`);
    const short = heap.length - 8;
    heap.fill(0x37, short);
    assert.throws(() => api[name](short, src, 0, 1), WebAssembly.RuntimeError);
    assert.deepEqual(heap.slice(short), new Uint8Array(8).fill(0x37), `${path}: ${name}, store trap leaves memory intact`);
  }
  if (api.byteDistance) {
    const other = start + 701;
    for (let rotation = 0; rotation < 16; ++rotation) {
      for (let i = 0; i < 256; ++i) {
        heap[src + i] = (i + rotation) & 255;
        heap[other + i] = (i * 37 + rotation * 13) & 255;
      }
      const expected = Uint8Array.from(heap.subarray(src, src + 256), (byte, i) =>
        (byte ^ heap[other + i]).toString(2).replaceAll("0", "").length);
      api.byteDistance(dst, src, other, 16);
      assert.deepEqual(heap.slice(dst, dst + 256), expected, `${path}: distance, rotation ${rotation}`);
      api.byteDistance(other, src, other, 16);
      assert.deepEqual(heap.slice(other, other + 256), expected, `${path}: distance, in place`);
    }
  }
  console.log(`${path} matched every byte in every lane, in-place writes, and the exact trap prefix`);
}
