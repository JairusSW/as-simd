import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, selected] = process.argv.slice(2);
const kernels = {
  cardinalityTotal: a => a,
  hammingTotal: (a, b) => a ^ b,
  maskedIntersectionTotal: (a, b) => a & ~b,
};
const counts = Uint8Array.from({ length: 256 }, (_, value) => value.toString(2).replace(/0/g, "").length);
const size = 32768;
let state = 0x310adcf9;
const input = Uint8Array.from({ length: size }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
const shapes = new Map();
for (const profile of ["plain", "control", "hand", "simd", "gp", "mixed", ...(selected ? ["selected"] : [])]) {
  const bytes = readFileSync(dir + "/" + profile + ".wasm");
  const module = b.readBinary(bytes);
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const data = new Uint8Array(exports.memory.buffer, base, size);
  data.set(input);
  for (const [name, combine] of Object.entries(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    shapes.set(profile + "/" + name, body);
    if (profile === "selected") {
      const single = name === "cardinalityTotal";
      const expected = selected === "arm64-wago" ? (single ? "mixed" : "simd") :
        selected === "x64-v8" ? (single ? "gp" : "mixed") : selected;
      assert.equal(body, shapes.get(expected + "/" + name), name);
    }
    if (profile === "simd" || profile === "mixed") assert.match(body, /i8x16\.popcnt\b/, name);
    if (profile === "gp" || profile === "mixed") assert.match(body, /i64\.load\b/, name);
    assert.equal(exports[name](0, 0xfffffff8, 0xfffffff8, 0), 0);
    assert.throws(() => exports[name](0, 0xfffffff8, 0xfffffff8, 124), WebAssembly.RuntimeError);
    for (const [a, b, count] of [
      [17, 16401, 0], [17, 16401, 1], [17, 16401, 4], [17, 16401, 5],
      [17, 16401, 123], [17, 16401, 124], [17, 16401, 125], [17, 16401, 251],
      [17, 33, 251], [17, 17, 251], [size - 2000, 21, 125], [21, size - 2000, 125],
      [size - 2000, 21, 126], [21, size - 1999, 125],
    ]) {
      const run = () => exports[name](base + 1024, base + a, base + b, count);
      const last = name === "cardinalityTotal" ? a : Math.max(a, b);
      if (last + count * 16 > size) {
        assert.throws(run, WebAssembly.RuntimeError, profile + "/" + name);
      } else {
        let expect = 0;
        for (let i = 0; i < count * 16; i++) expect += counts[combine(input[a + i], input[b + i]) & 255];
        assert.equal(run() >>> 0, expect, profile + "/" + name);
      }
    }
    assert.deepEqual(data, input);
  }
  module.dispose();
}
