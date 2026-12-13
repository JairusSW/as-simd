import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { fuseSaturatingGain } from "../../transform/lib/saturating-gain.js";

const [dir] = process.argv.slice(2);
const kernels = [
  ["pcmGain2", 2, 2],
  ["pcmGain4", 2, 4],
  ["lumaGain3", 1, 3],
  ["pcmInvertGain2", 2, -2],
];
for (const profile of ["plain", "control", "auto", "hand", "hand-auto"]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const wat = readFileSync(`${dir}/${profile}.wat`, "utf8");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const input = api.__pin(api.__new(4 * 65536 + 2, 1)) + 1;
  const output = input + 2 * 65536;
  const memory = new DataView(api.memory.buffer);
  for (const [name, width, gain] of kernels) {
    const body = wat.match(new RegExp(`^ \\(func [^\\n]+/${name} \\(param[\\s\\S]+?^ \\)`, "m"))?.[0];
    assert.ok(body, name);
    const widened = profile === "plain" || profile === "control";
    assert.equal(/\.narrow_i(?:16|32)x/.test(body), widened, `${profile} ${name}`);
    const bytes = width === 1;
    const size = bytes ? 256 : 65536;
    const offset = bytes ? 0 : -32768;
    const put = bytes ? (i, x) => memory.setUint8(i, x) : (i, x) => memory.setInt16(i, x, true);
    const get = bytes ? i => memory.getUint8(i) : i => memory.getInt16(i, true);
    for (let i = 0; i < size; ++i) put(input + width * i, offset + i);
    api[name](output, input, 0, size * width / 16);
    for (let i = 0; i < size; ++i) {
      const expected = Math.min(size + offset - 1, Math.max(offset, (i + offset) * gain)) | 0;
      assert.equal(get(output + width * i), expected, `${profile} ${name} lane ${i}`);
    }
  }
}
const m = new b.Module();
m.setFeatures(b.Features.SIMD128);
const v = i => m.local.get(i, b.v128);
const constant = n => m.i32x4.splat(m.i32.const(n));
const narrow = (lo, hi) => m.i16x8.narrow_i32x4_s(lo, hi);
const left = (source, gain) => m.i32x4.mul(m.i32x4.extend_low_i16x8_s(source), gain);
const hi = (source, gain) => m.i32x4.mul(m.i32x4.extend_high_i16x8_s(source), gain);
const saved = () => m.local.tee(1, constant(4), b.v128);
const cases = [
  narrow(left(v(0), saved()), m.i32x4.extmul_high_i16x8_s(v(0), v(1))),
  narrow(left(v(0), constant(4)), hi(v(0), constant(3))),
  narrow(m.i32x4.shl(m.i32x4.extend_low_i16x8_s(v(0)), m.i32.const(17)),
    m.i32x4.shl(m.i32x4.extend_high_i16x8_s(v(0)), m.i32.const(17))),
  narrow(m.i32x4.mul(saved(), m.i32x4.extend_low_i16x8_s(
    m.local.tee(0, m.local.tee(1, constant(9), b.v128), b.v128))),
    hi(v(0), v(1))),
];
for (const [index, expr] of cases.entries()) {
  const func = m.addFunction("unfused" + index, b.v128, b.v128, [b.v128], expr);
  assert.equal(fuseSaturatingGain(m, func, expr), expr, "unsafe or unsupported gain");
}
m.dispose();
console.log("Saturating gains matched every lane value and rejected unsafe coefficient reuse.");
