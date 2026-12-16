import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { fuseFloatBlend } from "../../transform/lib/float-blend.js";

const [fixture, ...paths] = process.argv.slice(2);
const byteBlend = process.env.AS_SIMD_BYTE_BLEND_CORPUS === "1";
const width = byteBlend ? 1 : 2;
const size = 65536 * width;
const second = size + 16;
const output = 2 * size + 32;
const payload = Buffer.alloc(2 * size + 16);
for (let lane = 0; lane < 65536; ++lane) {
  if (byteBlend) {
    payload[lane] = lane & 255;
    payload[second + lane] = lane >>> 8;
  } else {
    payload.writeUInt16LE(lane, 2 * lane);
    payload.writeUInt16LE((lane * 1889 + 33569) & 65535, second + 2 * lane);
  }
}
writeFileSync(fixture, payload);

const kernels = byteBlend ? [
  ["featureQuarter", true, 3, 4], ["lumaQuarter", false, 3, 4],
  ["featureMean", true, 1, 2], ["exposureBytes", false, 1, 2],
] : [
  ["dryWetMix", true, 3, 4], ["lumaBlendQuarter", false, 3, 4],
  ["centerChannel", true, 1, 2], ["exposureMean", false, 1, 2],
];
for (const path of paths) {
  const wasm = readFileSync(path);
  if (/\/(half-up|ceil)\.wasm$/.test(path)) {
    const m = b.readBinary(wasm);
    for (const [name] of kernels) {
      const { value } = b.getExportInfo(m.getExport(name));
      const { body } = b.getFunctionInfo(m.getFunction(value));
      const text = b.emitText(body);
      assert.match(text, byteBlend ? /i8x16\.avgr_u/ : /i16x8\.avgr_u/, name);
      assert.doesNotMatch(text, /f32x4\.|i32x4\.extend_(low|high)_i16x8/, name);
      if (byteBlend) assert.doesNotMatch(text, /i16x8\.extend_(low|high)_i8x16/, name);
    }
    m.dispose();
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(7) * 65536;
  const bytes = new Uint8Array(api.memory.buffer, base);
  const data = new DataView(api.memory.buffer, base);
  for (const phase of [0, 1]) {
    const a = phase, c = a + second, dst = a + output;
    bytes.set(payload, a);
    for (let residue = 0; residue < (byteBlend ? 1 : 8); ++residue) {
      if (!byteBlend) {
        for (let i = 0; i < size; i += 2)
          data.setUint16(c + i, (payload.readUInt16LE(second + i) & ~7) | residue, true);
      }
      for (const [name, signed, weight, denom] of kernels) {
        const read = `get${signed ? "Int" : "Uint"}${width * 8}`;
        api[name](base + dst, base + a, base + c, size / 16);
        for (let i = 0; i < size; i += width) {
          const x = data[read](a + i, true), y = data[read](c + i, true);
          const scaled = x * weight + y;
          const floor = Math.floor(scaled / denom);
          const half = denom / 2;
          const remainder = scaled - floor * denom;
          const expected = floor + Number(remainder > half || (remainder === half && (floor & 1) !== 0));
          assert.equal(data[read](dst + i, true), expected, `${path}: ${name} inputs ${x}, ${y}`);
        }
      }
    }
  }
}

if (byteBlend) {
  const m = new b.Module();
  const get = index => m.local.get(index, b.v128);
  const term = x => m.f32x4.mul(m.f32x4.convert_i32x4_u(x), m.f32x4.splat(m.f32.const(0.5)));
  const mix = (a, c) => m.i32x4.trunc_sat_f32x4_s(m.f32x4.nearest(m.f32x4.add(term(a), term(c))));
  function halfword(first, second, a, c) {
    return m.i16x8.narrow_i32x4_u(
      mix(m.i32x4.extend_low_i16x8_u(first), m.i32x4.extend_low_i16x8_u(second)),
      mix(m.i32x4.extend_high_i16x8_u(get(a)), m.i32x4.extend_high_i16x8_u(get(c))));
  }
  function bytes(temp) {
    return m.i8x16.narrow_i16x8_u(
      halfword(m.local.tee(2, m.i16x8.extend_low_i8x16_u(get(0)), b.v128),
        m.local.tee(3, m.i16x8.extend_low_i8x16_u(get(1)), b.v128), 2, 3),
      halfword(m.local.tee(temp, m.i16x8.extend_high_i8x16_u(get(0)), b.v128),
        m.local.tee(4, m.i16x8.extend_high_i8x16_u(get(1)), b.v128), temp, 4));
  }
  const unsafe = bytes(1);
  const params = b.createType([b.v128, b.v128]);
  const func = m.addFunction("blend", params, b.v128, [b.v128, b.v128, b.v128], unsafe);
  assert.equal(fuseFloatBlend(m, func, unsafe, "ceil", true), unsafe, "high-half tee clobbers the other input");
  const safe = bytes(0);
  assert.notEqual(fuseFloatBlend(m, func, safe, "ceil", true), safe, "high-half tee can reuse its own input's local");
  m.dispose();
}
console.log(byteBlend
  ? "Signed and unsigned packed blends matched all 65,536 byte pairs at both alignments."
  : "Signed and unsigned packed blends matched every halfword and all eight low-bit patterns at both alignments.");
