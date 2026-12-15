import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir] = process.argv.slice(2);
const programs = {
  stereoPcm: { width: 4, lanes: 1, settings: 0 },
  imageChannels: { width: 4, lanes: 4, settings: 16 },
  unitConversion: { width: 8, lanes: 2, settings: 32 },
  distanceBinning: { width: 8, lanes: 1, settings: 48 },
};
const size = 4096;
const profiles = {};
for (const name of ["plain", "control", "auto"]) {
  const wasm = readFileSync(`${dir}/${name}.wasm`);
  const module = b.readBinary(wasm);
  for (const [kernel, { width }] of Object.entries(programs)) {
    const { value } = b.getExportInfo(module.getExport(kernel));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const type = width === 4 ? "f32x4" : "f64x2";
    assert.ok(body.includes(`${type}.div`), kernel);
    assert.equal(body.includes(`${type}.mul`), name === "auto", kernel);
  }
  module.dispose();
  const { instance: { exports } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  profiles[name] = { exports, base };
}

let random = 0x47165e3b;
const fixture = Uint8Array.from({ length: size }, () => {
  random ^= random << 13;
  random ^= random >>> 17;
  random ^= random << 5;
  return random;
});
const testLayouts = [
  [1029, 9, 0], [1029, 9, 31], [1029, 9, 32], [1029, 9, 35],
  [9, 9, 35], [9, 13, 35], [13, 9, 35],
  [size - 550, 9, 35], [9, size - 550, 35],
];
for (const [kernel, { width, lanes, settings }] of Object.entries(programs)) {
  const field = width === 4 ? "Float32" : "Float64";
  const max = width === 4 ? 127 : 1023;
  const put = (view, offset, value) => view[`set${field}`](offset, value, true);
  const get = (view, offset) => view[`get${field}`](offset, true);
  const parameters = [-max, 1 - max, 0, max - 1, max].map(exp => 2 ** exp);
  parameters.push(3, -3.25, 1.0000001192092896, 0, -0, Infinity, -Infinity, NaN,
    width === 4 ? 2 ** -149 : Number.MIN_VALUE);
  const divisorPtr = 2240;

  function check(divisor, dst, src, blocks) {
    const data = fixture.slice();
    const view = new DataView(data.buffer);
    [0, -0, Infinity, -Infinity, NaN, 2 ** -max, 2 ** max, -1, 1].forEach((value, i) => {
      put(view, src + i * width, value);
    });
    for (let i = 0; i < lanes; i++) {
      const scale = i === lanes - 1 ? divisor : i % 2 ? -8 : 32;
      put(view, divisorPtr + settings + i * width, scale);
    }
    const end = dst + Math.min(blocks, Math.floor((size - Math.max(dst, src)) / 16)) * 16;
    const label = `${kernel}/${divisor}/${dst}/${src}/${blocks}`;
    const results = Object.values(profiles).map(({ exports, base }) => {
      const target = new Uint8Array(exports.memory.buffer, base, size);
      target.set(data);
      const run = () => exports[kernel](base + dst, base + src, base + divisorPtr, blocks);
      if (end < dst + blocks * 16) assert.throws(run, WebAssembly.RuntimeError, label);
      else run();
      return target.slice();
    });
    for (const result of results.slice(1)) {
      assert.deepEqual(result.subarray(0, dst), results[0].subarray(0, dst), label);
      assert.deepEqual(result.subarray(end), results[0].subarray(end), label);
      const original = new DataView(results[0].buffer);
      const optimized = new DataView(result.buffer);
      for (let offset = dst; offset < end; offset += width)
        assert.ok(Object.is(get(original, offset), get(optimized, offset)), label);
    }
  }

  for (const parameter of parameters)
    for (const layout of testLayouts) check(parameter, ...layout);
  // Cover every normally represented exponent, including the first fallback
  // exponent on either side of the range of normal reciprocals.
  for (let power = 1 - max; power <= max; power++)
    check((power & 1 ? 1 : -1) * 2 ** power, 1029, 9, 35);
}
const changing = readFileSync(`${dir}/changing.wasm`);
const module = b.readBinary(changing);
const { value } = b.getExportInfo(module.getExport("scaleRamp"));
const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
assert.match(body, /f32x4\.div/);
assert.doesNotMatch(body, /f32x4\.mul/);
module.dispose();
const { instance: { exports } } = await WebAssembly.instantiate(changing, {
  env: { abort() { throw Error("unexpected abort"); } },
});
const base = exports.memory.grow(1) * 65536;
const memory = new Float32Array(exports.memory.buffer, base, 4096);
memory.fill(12, 0, 160);
memory[1024] = 2;
exports.scaleRamp(base + 2048, base, base + 4096, 40);
for (let block = 0; block < 40; block++)
  for (let lane = 0; lane < 4; lane++)
    assert.equal(memory[512 + 4 * block + lane], Math.fround(12 / (2 + block)));

console.log("Runtime reciprocals matched stock SIMD across exponent ranges, aliases, and traps.");
