import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { UpperLaneInterleaver } from "../lib/shuffle-widen.js";

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
for (const [width, vector] of [[1, m.i16x8], [2, m.i32x4], [4, m.i64x2]]) {
  const narrow = { 1: "i8x16", 2: "i16x8", 4: "i32x4" }[width];
  for (const half of ["low", "high"]) for (const sign of ["s", "u"]) {
    for (const shift of [8 * width, 8 * width + 1]) {
      const name = `place_${width}_${half}_${sign}_${shift}`;
      const dst = m.local.get(0, b.i32);
      const src = m.local.get(1, b.i32);
      const load = m.v128.load(0, 1, src);
      const wide = vector[`extend_${half}_${narrow}_${sign}`](load);
      const result = vector.shl(wide, m.i32.const(shift));
      m.addFunction(name, b.createType([b.i32, b.i32]), b.none, [], m.v128.store(0, 1, dst, result));
      m.addFunctionExport(name, name);
    }
  }
}
function instantiate() {
  assert.equal(m.validate(), 1);
  return new WebAssembly.Instance(new WebAssembly.Module(m.emitBinary())).exports;
}

const original = instantiate();
const pass = new UpperLaneInterleaver(m);
pass.run();
assert.equal(pass.rewrites, 12);
const optimized = instantiate();
m.dispose();

const [expected, actual] = [original, optimized].map(api => {
  const memory = new Uint8Array(api.memory.buffer);
  const results = [];
  for (const [name, run] of Object.entries(api)) {
    if (name === "memory") continue;
    for (let seed = 0; seed < 256; ++seed) {
      for (let byte = 0; byte < 16; ++byte) memory[1 + byte] = seed ^ (byte * 21);
      run(33, 1);
      results.push(memory.slice(33, 49));
    }
    memory.fill(0xa5, 33, 49);
    assert.throws(() => run(33, memory.length - 15), WebAssembly.RuntimeError);
    assert.ok(memory.slice(33, 49).every(byte => byte === 0xa5));
  }
  return results;
});
assert.deepEqual(actual, expected);
console.log("Upper-lane interleaving matched three widths, both halves, and boundary traps.");
