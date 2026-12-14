import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir, ...extra] = process.argv.slice(2);
const streaming = extra[0] === "--stream";
const inputs = streaming ? ["plain", ...extra.slice(1)] :
  ["plain", "control", "mask", "subtract", "predicted", "auto", "branch", "split", "store", ...extra];
const data = inputs.map(name => readFileSync(join(dir, name + ".wasm")));
if (!streaming) {
  assert.notDeepEqual(data[1], data[5]);
  assert.notDeepEqual(data[5], data[6]);
  assert.notDeepEqual(data[5], data[7]);
  assert.notDeepEqual(data[6], data[8]);
}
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
  const blocks = streaming ? 17 : 1;
  const lanes = 128 / size * blocks, bytes = size / 8;
  const span = 16 * blocks;
  const limit = 1 << (size - 1);
  for (let i = 0; i * lanes < (size === 8 ? 65536 : 128000); i++) {
    const left = Array.from({ length: lanes }, (_, lane) => size === 8
      ? ((i * lanes + lane) & 255) - 128 : i < 49 ? edge[i % 7] : next());
    const right = Array.from({ length: lanes }, (_, lane) => size === 8
      ? (((i * lanes + lane) >>> 8) & 255) - 128 : i < 49 ? edge[Math.floor(i / 7)] : next());
    for (const { e, ptr, memory } of variants) {
      const src = ptr + 3, mix = ptr + span + 5, dst = ptr + 2 * span + 9;
      for (let lane = 0; lane < lanes; lane++) {
        const offset = lane * bytes;
        memory["setInt" + size](src + offset, left[lane], true);
        memory["setInt" + size](mix + offset, right[lane], true);
      }
      for (const mode of ["mix", "difference"]) {
        e[mode + size](dst, src, mix, blocks);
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
