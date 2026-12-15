import assert from "node:assert/strict";
import b from "assemblyscript/binaryen";
import { scheduleNativeFloatScale } from "../../transform/lib/native-float-scale.js";

for (const admission of ["probe", "adaptive"]) {
  const m = new b.Module();
  m.setFeatures(b.Features.MVP | b.Features.SIMD128);
  m.setMemory(1, 1, "memory");
  const at = index => m.local.get(index, b.i32);
  const factor = () => m.f64x2.splat(m.f64.const(2 ** 32));
  const value = m.v128.load(0, 1, at(1));
  const update = [m.v128.store(0, 1, at(0), m.f64x2.mul(m.f64x2.div(value, factor()), factor())),
    ...[0, 1].map(index => m.local.set(index, m.i32.add(at(index), m.i32.const(16))))];
  const fn = m.addFunction("prefix", b.createType([b.i32, b.i32, b.i32]), b.i32, [], m.i32.const(0));
  const prefix = scheduleNativeFloatScale(m, fn, update, 2, -1, "prefix-loop", 8, 0, admission);
  assert.ok(prefix);
  b.Function.setBody(fn, m.block(null, [prefix, at(2)], b.i32));
  m.addFunctionExport("prefix", "prefix");
  assert.ok(m.validate());
  const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
  const input = new Float64Array(api.memory.buffer, 0, 512);
  const output = new Float64Array(api.memory.buffer, 8192, 512);
  const tiny = Number.MIN_VALUE;

  const scenarios = [
    { runs: [], remaining: 0 },
    { runs: [[8, 40]], remaining: admission === "adaptive" ? 240 : 0 },
    { runs: [[72, 73], [96, 97]], remaining: 0 },
    { runs: [[0, 256]], remaining: 256 },
  ];
  for (const { runs, remaining } of scenarios) {
    input.fill(1.25);
    for (const [first, last] of runs) input.fill(tiny, first * 2, last * 2);
    output.fill(-43);
    assert.equal(api.prefix(8192, 0, 256), remaining, admission);
    const written = 2 * (256 - remaining);
    for (let lane = 0; lane < output.length; lane++) {
      const expected = lane >= written ? -43 : input[lane] / 2 ** 32 * 2 ** 32;
      assert.equal(output[lane], expected, `${admission} lane ${lane}`);
    }
  }
  assert.equal(api.prefix(8192, 0, 63), 63);
  assert.equal(api.prefix(8, 0, 256), 256);
  assert.equal(api.prefix(8192, 0, 0xffffffff) >>> 0, 0xffffffff);
  m.dispose();
}
console.log("The native probe and adaptive handoff leave the first unwritten tile for the original SIMD loop.");
