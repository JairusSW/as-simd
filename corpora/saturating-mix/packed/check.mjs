import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...extra] = process.argv.slice(2);
const inputs = ["plain", "control", "mask", "subtract", "predicted", "auto", "branch", "split", "store", ...extra];
const data = inputs.map(name => readFileSync(join(dir, name + ".wasm")));
assert.notDeepEqual(data[1], data[5]);
assert.notDeepEqual(data[5], data[6]);
assert.notDeepEqual(data[5], data[7]);
assert.notDeepEqual(data[6], data[8]);
const variants = await Promise.all(data.map(async wasm => {
  const { instance } = await WebAssembly.instantiate(wasm, { env: { abort() { throw Error("abort"); } } });
  const e = instance.exports;
  const ptr = e.__pin(e.__new(1024, 1));
  return { e, ptr, memory: new DataView(e.memory.buffer) };
}));
let state = 0x63617272;
function next() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return (state << 16) >> 16;
}
const edge = [-32768, -32767, -1, 0, 1, 32766, 32767];
for (const size of [8, 16]) {
  const lanes = 128 / size, bytes = size / 8;
  const limit = 1 << (size - 1);
  for (let i = 0; i < (size === 8 ? 4096 : 16000); i++) {
    const left = Array.from({ length: lanes }, (_, lane) => size === 8
      ? ((i * lanes + lane) & 255) - 128 : i < 49 ? edge[i % 7] : next());
    const right = Array.from({ length: lanes }, (_, lane) => size === 8
      ? ((i * lanes + lane) >>> 8) - 128 : i < 49 ? edge[Math.floor(i / 7)] : next());
    for (const { e, ptr, memory } of variants) {
      const src = ptr + 3, mix = ptr + 21, dst = ptr + 41;
      for (let lane = 0; lane < lanes; lane++) {
        const offset = lane * bytes;
        memory["setInt" + size](src + offset, left[lane], true);
        memory["setInt" + size](mix + offset, right[lane], true);
      }
      for (const mode of ["mix", "difference"]) {
        e[mode + size](dst, src, mix, 1);
        for (let lane = 0; lane < lanes; lane++) {
          const n = left[lane] + (mode === "mix" ? right[lane] : -right[lane]);
          assert.equal(memory["getInt" + size](dst + lane * bytes, true),
            Math.min(limit - 1, Math.max(-limit, n)));
        }
      }
    }
  }
}
console.log("Packed signed saturation matched all byte pairs and 128,000 halfword pairs.");
