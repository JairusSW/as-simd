import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const gains = { windowPositive: 21357, windowNegative: -12345, phaseReverse: -32768, mixWindow: 24576 };
const clamp = value => Math.min(32767, Math.max(-32768, value));
const length = 65536 * 2;
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.memory.grow(5) * 65536 + 1;
  const dst = src + length + 2;
  const view = new DataView(api.memory.buffer);
  for (let offset = 0; offset < length; offset += 2) view.setUint16(src + offset, offset >>> 1, true);
  for (const [kernel, gain] of Object.entries(gains)) {
    for (let offset = 0; offset < length; offset += 2) view.setInt16(dst + offset, offset & 2 ? 32767 : -32768, true);
    api[kernel](dst, src, 0, length / 16);
    for (let offset = 0; offset < length; offset += 2) {
      const product = clamp((view.getInt16(src + offset, true) * gain + 16384) >> 15);
      const expected = kernel === "mixWindow" ? clamp(product + (offset & 2 ? 32767 : -32768)) : product;
      assert.equal(view.getInt16(dst + offset, true), expected, `${kernel} lane ${offset / 2}`);
    }
  }
}
console.log("Constant Q15 windows and saturating mixes matched the complete signed halfword range.");
