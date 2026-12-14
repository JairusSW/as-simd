import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const root = process.argv[2] ?? "build/corpora/vector-equality";
const filenames = [
  "masked-arm64-wago/plain.wasm",
  "masked-arm64-wago/control.wasm",
  "masked-arm64-wago/direct.wasm",
  "masked-arm64-wago/hand.wasm",
  "masked-unfactored-arm64-wago/auto.wasm",
  "masked-factor-arm64-wago/auto.wasm",
];
for (const filename of filenames) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(root + "/" + filename), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const data = new DataView(api.memory.buffer);
  const writeRecord = ptr => {
    for (let i = 0; i < 8; ++i) data.setUint16(ptr + i * 2, i % 2 ? 0xdfff : 0xdbff, true);
  };
  for (const blocks of [0, 1, 7, 8, 9, 16, 17, 32, 65]) {
    const ptr = base + 1;
    for (let i = 0; i < blocks; ++i) writeRecord(ptr + i * 16);
    assert.equal(api.surrogateGroups(ptr, blocks), blocks);
    for (let i = 0; i < blocks; ++i) {
      for (let lane = 0; lane < 8; ++lane) {
        for (const value of [0, 65, 0xd7ff, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000, 0xffff]) {
          const want = ((value & 0xfc00) === (lane % 2 ? 0xdc00 : 0xd800)) ? blocks : blocks - 1;
          data.setUint16(ptr + i * 16 + lane * 2, value, true);
          assert.equal(api.surrogateGroups(ptr, blocks), want, [filename, blocks, i, lane, value].join("/"));
        }
        writeRecord(ptr + i * 16);
      }
    }
  }
  for (let lane = 0; lane < 8; ++lane) {
    const blocks = 9, ptr = base + 3;
    for (let i = 0; i < blocks; ++i) writeRecord(ptr + i * 16);
    const unit = ptr + 16 * (lane & 7) + lane * 2;
    for (let value = 0; value < 65536; ++value) {
      data.setUint16(unit, value, true);
      const count = api.surrogateGroups(ptr, blocks);
      const want = ((value & 0xfc00) === (lane % 2 ? 0xdc00 : 0xd800)) ? blocks : blocks - 1;
      if (count !== want) assert.equal(count, want, [filename, lane, value].join("/"));
    }
  }
  const end = data.byteLength;
  for (const blocks of [1, 7, 8, 9, 16]) {
    const ptr = end - 16 * blocks;
    for (let i = 0; i < blocks; ++i) writeRecord(ptr + 16 * i);
    assert.equal(api.surrogateGroups(ptr, blocks), blocks);
    assert.throws(() => api.surrogateGroups(ptr + 1, blocks), WebAssembly.RuntimeError);
    assert.throws(() => api.surrogateGroups(0xfffffff0, blocks), WebAssembly.RuntimeError);
  }
}
console.log("Masked SWAR records matched every UTF-16 value in each lane and preserved page-edge traps.");
