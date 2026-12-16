import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const directory = process.argv[2];
const cases = [
  ["lumaMidpoint", 8, false, (a, b) => a + b > 254],
  ["lumaHighlights", 8, false, (a, b) => a + b > 400],
  ["depthShadows", 16, false, (a, b) => a + b <= 24574],
  ["activeOverlay", 8, false, (a, b) => a + b > 0],
  ["lumaResidual", 8, false, (a, b) => a - b <= 23],
  ["pcmMixActivity", 16, true, (a, b) => a + b > 8191, true],
  ["pcmResidualNegative", 16, true, (a, b) => a < b],
  ["pcm8MixNegative", 8, true, (a, b) => a + b < 0],
];
const pairs = 65536;
const stride = 2 * pairs + 16;
for (const profile of ["plain", "polyfill", "control", "hand", "auto"]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(`${directory}/${profile}.wasm`), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.__pin(api.__new(3 * stride, 1));
  const a = base + 1, b = base + stride + 3, dst = base + 2 * stride + 5;
  for (const [name, width, signed, test, count] of cases) {
    const bytes = width / 8, lanes = 16 / bytes, blocks = pairs / lanes;
    let view = new DataView(api.memory.buffer);
    const boundary = [0, 1, 0x7fff, 0x8000, 0xffff, 8191, 24574];
    for (let i = 0; i < pairs; i++) {
      if (width === 8) {
        view.setUint8(a + i, i);
        view.setUint8(b + i, i >>> 8);
      } else {
        const x = (i * 40503) & 0xffff;
        const bias = i % 3 - 1;
        const y = i < pairs / 4 ? x + bias : i < pairs / 2 ? 8191 - x + bias :
          i < pairs * 3 / 4 ? 24574 - x + bias : boundary[i % boundary.length];
        view.setUint16(a + 2 * i, x, true);
        view.setUint16(b + 2 * i, y, true);
      }
    }
    api[name](dst, a, b, blocks);
    view = new DataView(api.memory.buffer);
    const read = (offset) => width === 8 ? signed ? view.getInt8(offset) : view.getUint8(offset) :
      signed ? view.getInt16(offset, true) : view.getUint16(offset, true);
    for (let block = 0; block < blocks; ++block) {
      let expected = 0;
      for (let lane = 0; lane < lanes; ++lane) {
        const offset = 16 * block + lane * bytes;
        if (test(read(a + offset), read(b + offset))) expected += count ? 1 : 1 << lane;
      }
      assert.equal(view.getUint16(dst + 2 * block, true), expected, `${profile} ${name} block ${block}`);
    }
  }
}
console.log("All byte pairs and 65,536 halfword pairs matched the scalar oracle for each profile.");
