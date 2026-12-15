import assert from "node:assert/strict";
import binaryen from "assemblyscript/binaryen";
import { groupAdler } from "../../transform/lib/adler-groups.js";

const b = binaryen;
const byteDots = process.argv.includes("--byte-dots") ? ["weights", "both"] : ["0"];
const copy = !process.argv.includes("--scan");
const factored = process.argv.includes("--factor-weights");
if (factored) {
  process.env.AS_SIMD_ADLER_PAIR_WEIGHTS = "1";
  process.env.AS_SIMD_ADLER_NARROW_REDUCTIONS = "1";
  process.env.AS_SIMD_ADLER_FACTOR_WEIGHTS = "1";
}
for (const [arch, byteDot] of ["x64", "arm64"].flatMap(arch => byteDots.map(mode => [arch, mode]))) {
  process.env.AS_SIMD_TARGET = arch;
  process.env.AS_SIMD_ADLER_BYTE_DOT = byteDot;
  for (const mode of factored ? ["vec4", "mix4"] : ["vec2", "vec4", "mix2", "mix4", "gp2"]) {
    process.env.AS_SIMD_ADLER_SCHEDULE = mode;
    const m = b.parseText(`(module (memory (export "memory") 3)
      (func $raw (export "raw") (param i32 i32 i32 i32 i32) (result i64) (i64.const 0)))`);
    m.setFeatures(m.getFeatures() | b.Features.SIMD128 | (byteDot === "0" ? 0 : b.Features.RelaxedSIMD));
    const fn = m.getFunction("raw");
    const slot = type => b._BinaryenFunctionAddVar(fn, type);
    const get = index => m.local.get(index, b.i32);
    const { i32: i, i64: w } = m;
    const byte = slot(b.i32);
    const body = m.block(null, [
      groupAdler(m, slot, "$groups", 0, 1, 2, 3, copy ? 4 : undefined),
      m.loop("$tail", m.if(i.lt_u(get(0), get(1)), m.block(null, [
        m.local.set(byte, i.load8_u(0, 1, get(0))),
        ...(copy ? [i.store8(0, 1, i.add(get(0), get(4)), get(byte))] : []),
        m.local.set(2, i.add(get(2), get(byte))),
        m.local.set(3, i.add(get(3), get(2))),
        m.local.set(0, i.add(get(0), i.const(1))),
        m.br("$tail"),
      ]))),
      w.or(w.shl(w.extend_u(get(3)), w.const(32)), w.extend_u(get(2))),
    ]);
    b._BinaryenFunctionSetBody(fn, body);
    const { instance: { exports: api } } = await WebAssembly.instantiate(m.emitBinary());
    m.dispose();
    const bytes = new Uint8Array(api.memory.buffer);
    const src = 163, dst = 70001;
    for (const length of [0, 1, 15, 16, 31, 32, 33, 63, 64, 65, 5551, 5552, 5553, 65537]) {
      for (const constant of [false, true]) {
        for (let j = 0; j < length; j++) bytes[src + j] = constant ? 255 : (j * 37 + (j >>> 3)) & 255;
        const seedA = 0xfffffffd, seedB = 0x7fffffe3;
        let a = seedA, c = seedB;
        for (const value of bytes.subarray(src, src + length)) {
          a = (a + value) >>> 0;
          c = (c + a) >>> 0;
        }
        const packed = BigInt.asIntN(64, (BigInt(c) << 32n) | BigInt(a));
        assert.equal(api.raw(src, src + length, seedA, seedB, dst - src), packed, `${arch} ${mode} ${byteDot} ${length}`);
        assert.deepEqual(bytes.subarray(dst, dst + length), copy ? bytes.subarray(src, src + length) : new Uint8Array(length));
      }
    }
  }
}
console.log(`All Adler ${copy ? "copy" : "scan"} schedules matched wrapping seeds, maximum byte values and group boundaries.`);
