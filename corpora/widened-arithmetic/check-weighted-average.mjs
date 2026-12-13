import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const count = 65536;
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
  for (let i = 0; i < count; i++)
    assert.equal(view.getUint8(dst + i), (3 * (i >> 8) + (i & 255) + 2) >> 2, file);

  const edges = [0, 1, 2, 3, 32767, 32768, 65532, 65533, 65534, 65535];
  for (let i = 0; i < count; i++) {
    const left = i < edges.length ** 2 ? edges[Math.floor(i / edges.length)] : i;
    const right = i < edges.length ** 2 ? edges[i % edges.length] : (Math.imul(i, 27611) + (i >>> 3)) & 65535;
    view.setUint16(a + i * 2, left, true);
    view.setUint16(b + i * 2, right, true);
  }
  api.lumaBlendQuarter16(dst, a, b, count / 8);
  for (let i = 0; i < count; i++) {
    const left = view.getUint16(a + i * 2, true);
    const right = view.getUint16(b + i * 2, true);
    assert.equal(view.getUint16(dst + i * 2, true), (3 * left + right + 2) >> 2, file);
  }
}
console.log("Quarter-weight blends match scalar rounding for all byte pairs and 65,536 halfword pairs.");
