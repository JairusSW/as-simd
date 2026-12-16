import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [dir, ...requested] = process.argv.slice(2);
const kernels = {
  openByte: ["Uint8", 1, 1, false],
  closePixelChannel: ["Uint8", 1, 4, true],
  openHeight: ["Int16", 2, 2, false],
  closeDepth: ["Uint32", 4, 4, true],
};
const size = 4096;
let seed = 0x8e232f4a;
const fixture = Uint8Array.from({ length: size }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
});
for (const profile of requested.length ? requested : ["plain", "control", "hand", "auto"]) {
  const bytes = readFileSync(`${dir}/${profile}.wasm`);
  const scalar = profile === "polyfill" || profile === "swar" ||
    (process.env.AS_SIMD_MORPHOLOGY_VERIFY_SWAR === "1" && profile !== "plain");
  if (!scalar) {
    const wasm = b.readBinary(bytes);
    for (const name of Object.keys(kernels)) {
      const { value } = b.getExportInfo(wasm.getExport(name));
      const body = b.emitText(b.getFunctionInfo(wasm.getFunction(value)).body);
      const extrema = body.match(/x(?:16|8|4)\.(?:min|max)_[su]/g).length;
      const bodyStores = body.match(/v128\.store/g).length;
      assert.equal(extrema, (profile === "auto" || profile === "hand" ? 5 : 8) * bodyStores, name);
    }
    wasm.dispose();
  }
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  // The stub allocator can still allocate fallback vector objects. Keep
  // their bump region away from the fixture at the last mapped page.
  const extraPages = scalar ? 128 : 1;
  const base = (exports.memory.grow(extraPages) + extraPages) * 65536 - size;
  const observed = new Uint8Array(exports.memory.buffer, base, size);
  for (const [name, [type, width, step, close]] of Object.entries(kernels)) {
    const inner = close ? Math.max : Math.min;
    const outer = close ? Math.min : Math.max;
    for (const [dst, src, blocks] of [
      [1409, 21, 0], [1409, 21, 1], [1409, 21, 65], [21, 21, 67],
      [43, 21, 67], [21, 43, 67], [21, size - 785, 51], [size - 785, 21, 51],
    ]) {
      const expected = fixture.slice();
      observed.set(expected);
      const data = new DataView(expected.buffer);
      let processed = 0;
      for (; processed < blocks; processed++) {
        const offset = processed * 16;
        const read = src + offset;
        const write = dst + offset;
        if (Math.max(read + 4 * step, write) + 16 > size) break;
        const block = [];
        for (let lane = 0; lane < 16; lane += width) {
          const [a, b, c, d, e] = Array.from({ length: 5 }, (_, tap) =>
            data[`get${type}`](read + lane + tap * step, true));
          block.push(outer(inner(a, b, c), inner(b, c, d), inner(c, d, e)));
        }
        block.forEach((value, lane) => data[`set${type}`](write + lane * width, value, true));
      }
      const run = () => exports[name](base + dst, base + src, 0, blocks);
      const label = `${profile}/${name}/${dst},${src},${blocks}`;
      if (processed < blocks) assert.throws(run, WebAssembly.RuntimeError, label);
      else run();
      assert.deepEqual(observed, expected, label);
    }
  }
}
console.log("All stencil variants matched the scalar oracle, including overlaps and trap prefixes.");
