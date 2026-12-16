import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { lowerExactFloatInteger } from "../../transform/lib/exact-float-integer.js";

const [fixture, ...paths] = process.argv.slice(2);
const length = 65536 * 2;
const payload = Buffer.alloc(2 * length + 16);
for (let lane = 0; lane < 65536; ++lane) {
  payload.writeUInt16LE((lane >>> 1) | ((lane & 1) << 15), 2 * lane);
  payload.writeUInt16LE((lane * 1889 + 33569) & 65535, length + 16 + 2 * lane);
}
writeFileSync(fixture, payload);

for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(7) * 65536;
  const memory = new Uint8Array(api.memory.buffer, base);
  const data = new DataView(api.memory.buffer, base);
  for (const phase of [0, 1]) {
    const a = phase, c = phase + length + 16, out = phase + 2 * length + 32;
    memory.set(payload, a);
    api.pcmMixGain(base + out, base + a, base + c, length / 16);
    for (let i = 0; i < length; i += 2) {
      const sample = 3 * data.getInt16(a + i, true) - 2 * data.getInt16(c + i, true);
      assert.equal(data.getInt16(out + i, true), Math.min(32767, Math.max(-32768, sample)), `${path}: PCM lane ${i / 2}`);
    }
    api.pixelGain(base + out, base + a, 0, length / 16);
    for (let i = 0; i < length; i += 4) {
      const lowByte = data.getUint8(a + i);
      assert.equal(data.getUint32(out + i, true), Math.min(255, lowByte * 3 + 24), `${path}: pixel ${i / 4}`);
    }
    api.depthOffset(base + out, base + a, 0, length / 16);
    for (let i = 0; i < length; i += 2) {
      const sample = 65535 - 2 * data.getUint16(a + i, true);
      assert.equal(data.getUint16(out + i, true), Math.max(0, sample), `${path}: depth lane ${i / 2}`);
    }
  }
}

const m = new b.Module();
const lanes = () => m.local.get(0, b.v128);
const half = () => m.i32x4.extend_low_i16x8_s(lanes());
const sample = () => m.f32x4.convert_i32x4_s(half());
const f = value => m.f32x4.splat(m.f32.const(value));
const trunc = value => m.i32x4.trunc_sat_f32x4_s(value);
const exact = trunc(m.f32x4.mul(sample(), f(512)));
assert.notEqual(lowerExactFloatInteger(m, exact), exact, "exact negative endpoint -2^24");
const shifted = trunc(m.f32x4.convert_i32x4_u(m.i32x4.shr_u(lanes(), m.i32.const(8))));
assert.notEqual(lowerExactFloatInteger(m, shifted), shifted, "logical shift fits the exact FP32 range");
const imprecise = m.f32x4.mul(sample(), f(513));
const cases = [
  [trunc(m.f32x4.min(imprecise, f(32767))), "a later clamp cannot prove the preceding multiply exact"],
  [trunc(m.f32x4.add(sample(), f(0.5))), "fractional constants"],
  [trunc(m.f32x4.mul(sample(), f(Infinity))), "nonfinite constants"],
  [trunc(m.f32x4.convert_i32x4_u(half())), "unsigned conversion of a potentially negative sign extension"],
  [trunc(m.f32x4.convert_i32x4_s(lanes())), "arbitrary 32-bit lanes may be rounded"],
];
for (const [value, name] of cases) assert.equal(lowerExactFloatInteger(m, value), value, name);
m.dispose();
console.log("Integer-backed float kernels matched the scalar oracle for all 65,536 halfword codes.");
