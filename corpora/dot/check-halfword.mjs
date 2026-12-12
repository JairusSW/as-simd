import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const weights = { stereoMid: [16384, 16384], stereoSide: [8192, -8192], colorMix: [4899, 9617], fullNegative: [-32768, -32768] };
const biases = { stereoMid: 16384, stereoSide: 1073741824, colorMix: -1073741824, fullNegative: 2147483647 };
const edge = [0x8000, 0x8001, 0xffff, 0, 1, 0x7fff];
const length = 65536 * 4;
for (const path of process.argv.slice(2).filter(option => option !== "--bias")) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(9) * 65536 + 1;
  const dst = src + length + 2;
  const memory = new DataView(api.memory.buffer);
  for (const first of [false, true]) {
    for (let lane = 0; lane < 65536; lane++) {
      memory.setUint16(src + lane * 4 + (first ? 0 : 2), lane, true);
      memory.setUint16(src + lane * 4 + (first ? 2 : 0), edge[lane % edge.length], true);
    }
    for (const [kernel, [a, b]] of Object.entries(weights)) {
      api[kernel](dst, src, 0, length / 16);
      for (let offset = 0; offset < length; offset += 4) {
        const bias = process.argv.includes("--bias") ? biases[kernel] : 0;
        const expected = (a * memory.getInt16(src + offset, true) + b * memory.getInt16(src + offset + 2, true) + bias) | 0;
        assert.equal(memory.getInt32(dst + offset, true), expected, `${kernel} at ${offset}`);
      }
    }
  }
}
console.log("Signed halfword dot products matched the scalar oracle across the complete 16-bit range.");
