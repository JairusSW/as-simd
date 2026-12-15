import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir] = process.argv.slice(2);
const conversions = {
  stereoPcm: [4, [32768, -32768, 32768, -32768]],
  imageChannels: [4, [256, 1024, 4096, 1]],
  unitConversion: [8, [1024, 1048576]],
  distanceBinning: [8, [-256, -256]],
};
const edges = {
  underflowAndOverflow: [8, [2 ** -1023, 2 ** 1023]],
  nonPowerOfTwo: [4, [256, 255, 3, 1]],
  nearPowerOfTwo: [8, [2.0000000000000004, 0.5]],
  extremeReciprocal: [4, [2 ** -149, 2 ** 127, 0, 1]],
  mutableDivisor: [4, [3, 3, 3, 3]],
};
const sets = [
  [conversions, ["plain", "control", "hand", "auto"], ""],
  [edges, ["plain", "auto"], "edge-"],
];
const size = 32768;
let state = 0x0d0f5e37;
const fixture = Uint8Array.from({ length: size }, () => {
  state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
  return state;
});
const special = [0, -0, Infinity, -Infinity, NaN, 2 ** -149, -(2 ** -149), 2 ** -126,
  Number.MIN_VALUE, -Number.MIN_VALUE, 2 ** -1022, Number.MAX_VALUE, -Number.MAX_VALUE,
  2 ** 127, -(2 ** 127), 1, -3.25];

for (const [kernels, profiles, prefix] of sets) for (const profile of profiles) {
  const wasm = readFileSync(`${dir}/${prefix}${profile}.wasm`);
  const module = b.readBinary(wasm);
  for (const name of Object.keys(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const eligible = !prefix || name === "underflowAndOverflow";
    if (profile === "auto" && eligible) assert.doesNotMatch(body, /f(?:32x4|64x2)\.div/, name);
    if (profile === "auto" && !eligible) assert.match(body, /f(?:32x4|64x2)\.div/, name);
  }
  module.dispose();
  const { instance: { exports } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("unexpected AssemblyScript abort"); } },
  });
  exports.updateDivisor?.();
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const data = new Uint8Array(exports.memory.buffer, base, size);
  const got = new DataView(data.buffer, data.byteOffset, size);
  for (const [name, [width, divisors]] of Object.entries(kernels)) {
    const field = width === 4 ? "Float32" : "Float64";
    const cases = [[3, 4099, 0], [3, 4099, 127], [3, 4099, 129],
      [4099, 4099, 130], [4099 + width, 4099, 129], [4099, 4099 + width, 129],
      [size - 2070, 4099, 130], [3, size - 2070, 130]];
    for (const [dst, src, blocks] of cases) {
      const expected = fixture.slice();
      const view = new DataView(expected.buffer);
      for (const [i, value] of special.entries()) {
        view[`set${field}`](src + i * width, value, true);
        if (i % 5 === 0) {
          // Construct signaling NaNs directly without conversion through JS.
          const offset = src + (i + special.length) * width;
          if (width === 4) view.setUint32(offset, 0x7f800001 + i, true);
          else view.setBigUint64(offset, 0x7ff0000000000001n + BigInt(i), true);
        }
      }
      data.set(expected);
      let completed = 0;
      for (let off = 0; off < blocks * 16; off += 16) {
        if (Math.max(dst, src) + off + 16 > size) break;
        const results = divisors.map((divisor, lane) => view[`get${field}`](src + off + lane * width, true) / divisor);
        for (const [lane, result] of results.entries())
          view[`set${field}`](dst + off + lane * width, result, true);
        completed += 16;
      }
      const call = () => exports[name](base + dst, base + src, 0, blocks);
      const label = `${prefix}${profile}/${name}/${dst},${src},${blocks}`;
      if (completed < blocks * 16) assert.throws(call, WebAssembly.RuntimeError, label);
      else call();
      assert.deepEqual(data.subarray(0, dst), expected.subarray(0, dst), label);
      assert.deepEqual(data.subarray(dst + completed), expected.subarray(dst + completed), label);
      for (let off = 0; off < completed; off += width) {
        const at = dst + off;
        const expectedValue = view[`get${field}`](at, true);
        const observed = got[`get${field}`](at, true);
        assert.ok(Object.is(observed, expectedValue), `${label}: ${observed} versus ${expectedValue} at ${off}`);
      }
    }
  }
}
console.log("Float reciprocals and unchanged divisions matched the oracle at normal values, exceptional values, aliases, and trap boundaries.");
