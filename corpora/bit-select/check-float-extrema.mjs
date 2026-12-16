import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { VectorReductionRewriter } from "../../transform/lib/vector-reduction.js";

const [fixture, ...paths] = process.argv.slice(2);
const edges = {
  4: [0, 0x80000000, 0x7f800000, 0xff800000, 0x7f800123, 0xffc54321,
    1, 0x80000001, 0x3f7fffff, 0x3f800000, 0x3f800001, 0xbf800000],
  8: [0n, 0x8000000000000000n, 0x7ff0000000000000n, 0xfff0000000000000n,
    0x7ff0000000000123n, 0xfff8000000054321n, 1n, 0x8000000000000001n,
    0x3fefffffffffffffn, 0x3ff0000000000000n, 0x3ff0000000000001n, 0xbff0000000000000n],
};
let state = 0x64167d28;
function next() {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state >>> 0;
}
const payload = Buffer.alloc(2 * 65536 + 16);
for (let i = 0; i < payload.length; i += 4)
  payload.writeUInt32LE(edges[4][i / 4] ?? next(), i);
writeFileSync(fixture, payload);

for (const path of paths) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  const view = new DataView(api.memory.buffer, base, 65536);
  for (const [name, width, chooseLeft] of [
    ["nearerDepth", 4, (a, b) => a < b],
    ["peakEnvelope", 8, (a, b) => !(a < b)],
    ["limitSpectrum", 4, a => !(a > 1)],
  ]) {
    const lanes = edges[width];
    const suffix = width === 4 ? "Uint32" : "BigUint64";
    const float = width === 4 ? "getFloat32" : "getFloat64";
    const raw = () => width === 4 ? next() : (BigInt(next()) << 32n) | BigInt(next());
    const size = 4096;
    for (const phase of [0, 1]) {
      const a = phase, b = 8192 + phase, out = 16384 + phase;
      for (let k = 0; k < size / width; ++k) {
        view[`set${suffix}`](a + k * width, k < lanes.length ** 2 ? lanes[k % lanes.length] : raw(), true);
        view[`set${suffix}`](b + k * width, lanes[Math.floor(k / lanes.length)] ?? raw(), true);
      }
      api[name](base + out, base + a, base + b, size / 16);
      for (let i = 0; i < size; i += width) {
        const lhs = view[float](a + i, true), rhs = view[float](b + i, true);
        const expected = chooseLeft(lhs, rhs) ? view[`get${suffix}`](a + i, true)
          : name === "limitSpectrum" ? 0x3f800000 : view[`get${suffix}`](b + i, true);
        assert.equal(view[`get${suffix}`](out + i, true), expected, `${path}: ${name} lane ${i / width}`);
      }
    }
  }
}

const m = new b.Module();
const get = index => m.local.get(index, b.v128);
const reducer = new VectorReductionRewriter(m);
const inclusive = m.v128.bitselect(get(0), get(1), m.f32x4.le(get(0), get(1)));
assert.equal(reducer.fuseExtremum(inclusive), inclusive, "an inclusive comparison has different signed-zero tie behavior");
const overwritten = m.v128.bitselect(get(0), m.local.tee(0, get(1), b.v128), m.f32x4.lt(get(0), get(0)));
assert.equal(reducer.fuseExtremum(overwritten), overwritten, "the second arm overwrites the value read by the first");
m.dispose();
console.log("Float extrema preserved all selected bits, including NaN payloads and signed zero.");
