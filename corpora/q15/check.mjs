import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const edges = [-32768, -32767, -16385, -16384, -1, 0, 1, 16383, 16384, 16385, 32766, 32767];
const clamp = n => Math.max(-32768, Math.min(32767, n));
const product = (a, b) => clamp(Math.floor((a * b + 16384) / 32768));
for (const target of ["portable", "x64"]) {
  for (const mode of ["plain", "auto", "off", "hand", "hand-plain"]) {
    const file = `build/corpora/q15/${target}-${mode}.wasm`;
    const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
    api.memory.grow(8);
    const bytes = new DataView(api.memory.buffer);
    const region = 65536 * 2 + 16;
    const a = 1, b = region + 3, dst = 2 * region + 5;
    for (const factor of edges) {
      for (let i = 0; i < 65536; i++) {
        bytes.setInt16(a + 2 * i, i - 32768, true);
        bytes.setInt16(b + 2 * i, factor, true);
      }
      api.applyWindow(dst, a, b, 8192);
      for (let i = 0; i < 65536; i++) assert.equal(bytes.getInt16(dst + 2 * i, true), product(i - 32768, factor));
      api.mixWindowed(dst, a, b, 8192);
      for (let i = 0; i < 65536; i++) assert.equal(bytes.getInt16(dst + 2 * i, true), clamp(2 * product(i - 32768, factor)));
    }
    // Model each full vector's reads before its writes, including overlap.
    for (const delta of [-2, 0, 2, 15]) {
      const base = 4096;
      const expected = new Uint8Array(256).map((_, i) => (i * 197 + 13) & 255);
      new Uint8Array(api.memory.buffer, base, 256).set(expected);
      const view = new DataView(expected.buffer);
      for (let i = 0; i < 4; i++) {
        const src = 32 + 16 * i;
        const out = Array.from({ length: 8 }, (_, j) => product(view.getInt16(src + 2 * j, true), view.getInt16(128 + 16 * i + 2 * j, true)));
        out.forEach((value, j) => view.setInt16(src + delta + 2 * j, value, true));
      }
      api.applyWindow(base + 32 + delta, base + 32, base + 128, 4);
      assert.deepEqual(new Uint8Array(api.memory.buffer, base, 256), expected);
    }
  }
}
console.log("Q15 windows and saturating mixes matched a scalar oracle on every sample value with twelve gains.");
