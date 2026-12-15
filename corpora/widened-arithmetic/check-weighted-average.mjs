import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const count = 65536;
const bias = Number(process.env.AS_SIMD_QUARTER_BIAS ?? 2);
const signed = process.env.AS_SIMD_QUARTER_SIGNED === "1";
const mix = (a, b) => (3 * a + b + bias) >> 2;
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const a = api.memory.grow(7) * 65536 + 1;
  const b = a + 2 * count + 1;
  const dst = b + 2 * count + 1;
  const view = new DataView(api.memory.buffer);
  for (let i = 0; i < count; i++) {
    view.setUint8(a + i, i >> 8);
    view.setUint8(b + i, i & 255);
  }
  api.lumaBlendQuarter(dst, a, b, count / 16);
  const readByte = index => signed ? view.getInt8(index) : view.getUint8(index);
  for (let i = 0; i < count; i++)
    assert.equal(readByte(dst + i), mix(readByte(a + i), readByte(b + i)), file);

  const edges = [0, 1, 2, 3, 32767, 32768, 65532, 65533, 65534, 65535];
  for (let i = 0; i < count; i++) {
    const left = i < edges.length ** 2 ? edges[Math.floor(i / edges.length)] : i;
    const right = i < edges.length ** 2 ? edges[i % edges.length] : (Math.imul(i, 27611) + (i >>> 3)) & 65535;
    view.setUint16(a + i * 2, left, true);
    view.setUint16(b + i * 2, right, true);
  }
  api.lumaBlendQuarter16(dst, a, b, count / 8);
  const readHalfword = index => signed ? view.getInt16(index, true) : view.getUint16(index, true);
  for (let i = 0; i < count; i++)
    assert.equal(readHalfword(dst + i * 2), mix(readHalfword(a + i * 2), readHalfword(b + i * 2)), file);
}
console.log("Quarter-weight blends match scalar rounding for all byte pairs and 65,536 halfword pairs.");
