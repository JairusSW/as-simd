import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { lowerExactFloatInteger } from "../../transform/lib/exact-float-integer.js";

const [fixture, ...paths] = process.argv.slice(2);
const size = 65536 * 2;
const other = size + 16;
const output = 2 * size + 32;
const payload = Buffer.alloc(2 * size + 16);
for (let lane = 0; lane < 65536; ++lane) {
  payload.writeUInt16LE(lane, 2 * lane);
  payload.writeUInt16LE((lane * 1889 + 33569) & 65535, other + 2 * lane);
}
writeFileSync(fixture, payload);

function nearestEven(value) {
  const floor = Math.floor(value);
  const fraction = value - floor;
  return floor + Number(fraction > 0.5 || (fraction === 0.5 && (floor & 1) !== 0));
}

for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(7) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base);
  const data = new DataView(api.memory.buffer, base);
  for (const phase of [0, 1]) {
    const a = phase, c = a + other, dst = a + output;
    bytes.set(payload, a);
    for (let residue = 0; residue < 8; ++residue) {
      for (let i = 0; i < size; i += 2)
        data.setUint16(c + i, (payload.readUInt16LE(other + i) & ~7) | residue, true);
      api.dryWetMix(base + dst, base + a, base + c, size / 16);
      for (let i = 0; i < size; i += 2) {
        const x = data.getInt16(a + i, true), y = data.getInt16(c + i, true);
        assert.equal(data.getInt16(dst + i, true), nearestEven(x * 0.75 + y * 0.25), `${path}: PCM lane ${i / 2}`);
      }
    }
    api.sensorBias(base + dst, base + a, 0, size / 16);
    for (let i = 0; i < size; i += 2) {
      const x = data.getInt16(a + i, true);
      const expected = Math.trunc(x * 0.75 - 0.5) | 0;
      assert.equal(data.getInt16(dst + i, true), expected, `${path}: sensor lane ${i / 2}`);
    }
    api.conservativeDepth(base + dst, base + a, 0, size / 16);
    for (let i = 0; i < size; i += 2) {
      const x = data.getUint16(a + i, true);
      const expected = Math.min(65535, Math.max(0, Math.ceil(x * 1.5 - 32.25)));
      assert.equal(data.getUint16(dst + i, true), expected, `${path}: depth lane ${i / 2}`);
    }
  }
}

const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
m.setMemory(1, 1, "memory");
const source = () => m.i32x4.extend_low_i16x8_s(m.v128.load(0, 1, m.i32.const(0)));
const f = value => m.f32x4.splat(m.f32.const(value));
const mul = x => m.f32x4.mul(m.f32x4.convert_i32x4_s(source()), f(x));
const trunc = x => m.i32x4.trunc_sat_f32x4_s(x);
const before = trunc(m.f32x4.floor(mul(0.75)));
const after = lowerExactFloatInteger(m, trunc(m.f32x4.floor(mul(0.75))), 0, true);
assert.equal(b.getExpressionId(after), b.SIMDShiftId);
const tiny = trunc(m.f32x4.ceil(mul(2 ** -30)));
assert.notEqual(lowerExactFloatInteger(m, tiny, 0, true), tiny);
const tooSmall = trunc(m.f32x4.ceil(mul(2 ** -31)));
assert.equal(lowerExactFloatInteger(m, tooSmall, 0, true), tooSmall);
m.addFunction("floor", b.none, b.none, [], m.block(null, [
  m.v128.store(16, 1, m.i32.const(0), before),
  m.v128.store(32, 1, m.i32.const(0), after),
]));
m.addFunctionExport("floor", "floor");
const intermediateRound = trunc(m.f32x4.add(m.f32x4.nearest(mul(0.75)), f(0.25)));
const inexact = trunc(mul(Math.fround(0.1)));
const largeNumerator = trunc(mul(1023.75));
for (const expr of [intermediateRound, inexact, largeNumerator])
  assert.equal(lowerExactFloatInteger(m, expr, 0, true), expr);
const { instance: { exports: floor } } = await WebAssembly.instantiate(m.emitBinary());
const data = new DataView(floor.memory.buffer);
for (let a = -32768; a < 32768; a += 4) {
  for (let i = 0; i < 4; ++i) data.setInt16(2 * i, a + i, true);
  floor.floor();
  for (let i = 0; i < 4; ++i) {
    assert.equal(data.getInt32(32 + 4 * i, true), data.getInt32(16 + 4 * i, true));
    assert.equal(data.getInt32(32 + 4 * i, true), Math.floor((a + i) * 0.75));
  }
}
m.dispose();
console.log("Fractional pipelines preserved floor, ceiling, truncation, and every nearest-even remainder for PCM16.");
