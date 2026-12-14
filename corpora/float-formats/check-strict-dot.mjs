import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const inputCases = [
  [0, -0, 1, -1, 0.5, -0.75],
  [1, 2 ** -24, -(2 ** 24), 2 ** 24, 0.125, 0.25],
  [1, 2 ** -53, -(2 ** 53), 2 ** 53, 0.125, 0.25],
  [2 ** -149, -(2 ** -149), 2 ** -126, 0.5, 1.5],
  [Number.MIN_VALUE, -Number.MIN_VALUE, 2 ** -1022, 0.5, 1.5],
  [2 ** 127, -(2 ** 127), Number.MAX_VALUE, -Number.MAX_VALUE, 1.5, -1.5],
  [NaN, 0, Infinity, -Infinity, 0.5],
];

for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const data = new DataView(api.memory.buffer);
  for (const [type, lanes, width, round] of [[32, 4, 4, Math.fround], [64, 2, 8, Number]]) {
    const write = data["setFloat" + type].bind(data);
    const read = data["getFloat" + type].bind(data);
    const dot = api["fp" + type + "Dot"];
    for (const [left, right] of [[base + 1, base + 1027], [base + 1, base + 8], [base + 5, base + 5]]) {
      for (const values of inputCases) {
        for (let i = 0; i < 128; ++i) {
          write(left + i * width, values[(i * 5 + (i >> 3)) % values.length], true);
          write(right + i * width, values[(i * 7 + 3) % values.length], true);
        }
        for (const blocks of [0, 1, 2, 3, 4, 5, 7, 8, 13, 31]) {
          const sums = Array(lanes).fill(0);
          for (let i = 0; i < blocks * lanes; ++i) {
            const lane = i % lanes, pos = i * width;
            sums[lane] = round(sums[lane] + round(read(left + pos, true) * read(right + pos, true)));
          }
          const lo = round(sums[0] + sums[1]);
          const expected = lanes === 4 ? round(lo + round(sums[2] + sums[3])) : lo;
          const dst = base + 3009;
          dot(dst, left, right, blocks);
          assert.equal(read(dst, true), expected, `${file}: f${type} at ${blocks} blocks`);
        }
      }
    }
    const left = base + 1, right = base + 1027;
    const output = base + 3009;
    const delta = type === 32 ? 2 ** -13 : 2 ** -27;
    const large = type === 32 ? 2 ** 24 : 2 ** 53;
    for (const [x, y] of [
      [[-1, 1 + delta, 0, 0], [1, 1 - delta, 1, 1]],
      [[large, 1, -large, 0], [1, 1, 1, 1]],
    ]) {
      for (let block = 0; block < 4; ++block) {
        for (let lane = 0; lane < lanes; ++lane) {
          const offset = 16 * block + width * lane;
          write(left + offset, lane === 0 ? x[block] : 0, true);
          write(right + offset, lane === 0 ? y[block] : 0, true);
        }
      }
      dot(output, left, right, 4);
      assert.equal(read(output, true), 0, `${file}: f${type} must preserve separate rounding and addition order`);
    }
    for (let i = 0; i < 4 * lanes; ++i) {
      write(left + i * width, 0.5, true);
      write(right + i * width, 1, true);
    }
    dot(left + width, left, right, 4);
    assert.equal(read(left + width, true), 2 * lanes, `${file}: destination aliases live input`);
    const dst = base + 3009, end = data.byteLength;
    for (const blocks of [1, 2, 3, 4, 5]) {
      for (const address of [end - blocks * 16 + 1, 0xfffffff8]) {
        write(dst, -1, true);
        assert.throws(() => dot(dst, address, base + 1, blocks), WebAssembly.RuntimeError);
        assert.equal(read(dst, true), -1);
        assert.throws(() => dot(dst, base + 1, address, blocks), WebAssembly.RuntimeError);
        assert.equal(read(dst, true), -1);
      }
    }
    dot(dst, end, end, 0);
    assert.equal(read(dst, true), 0);
  }
  console.log(file + " matched ordered FP32 and FP64 dot products and exact trap spans");
}
