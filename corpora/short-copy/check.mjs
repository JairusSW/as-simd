import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance: { exports: api } } = await WebAssembly.instantiate(
  readFileSync("build/corpora/short-copy/hand.wasm"),
);
const start = api.memory.grow(1) * 65536;
const memory = new Uint8Array(api.memory.buffer);
const end = memory.length;
const input = Uint8Array.from({ length: 128 }, (_, i) => i * 73);
for (const copy of [api.fixed, api.ranges]) {
  for (const size of [...Array(66).keys()]) {
    for (const delta of [-32, -15, -7, -1, 0, 1, 7, 15, 32]) {
      const expected = input.slice();
      expected.copyWithin(32 + delta, 32, 32 + size);
      memory.set(input, start);
      copy(start + 32 + delta, start + 32, size);
      assert.deepEqual(memory.slice(start, start + 128), expected);
    }
    for (const ptr of [end - size, end - size + 1, end, end + 1, 0xffffffff]) {
      for (const [dst, src] of [[ptr, start], [start, ptr]]) {
        memory.set(input, start);
        memory.set(input, end - 128);
        if (dst + size <= end && src + size <= end) {
          copy(dst, src, size);
          continue;
        }
        assert.throws(() => copy(dst, src, size), WebAssembly.RuntimeError);
        assert.deepEqual(memory.slice(start, start + 128), input);
        assert.deepEqual(memory.slice(-128), input);
      }
    }
  }
}
console.log("All short copies preserved overlaps and memory contents after traps.");
