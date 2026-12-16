import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const kernels = [
  ["dilateMask3x3", 3, 3, 1, Math.max, x => x > 231],
  ["erodeMask4x5", 4, 5, 1, Math.min, x => x > 13],
  ["depthMask4x5", 4, 5, 2, Math.max, x => x <= 28000],
  ["erodeMask4x9", 4, 9, 1, Math.min, x => x <= 8],
];
const files = process.argv.slice(2);
const profiles = await Promise.all(files.map(async file => {
  const data = readFileSync(file);
  const { instance: { exports: api } } = await WebAssembly.instantiate(data, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  if (/\/rows(?:-chain|-index)?\.wasm$/.test(file)) {
    const module = b.readBinary(data);
    for (const [name] of kernels) {
      const { value } = b.getExportInfo(module.getExport(name));
      assert.match(b.emitText(b.getFunctionInfo(module.getFunction(value)).body), /\(memory\.size(?:\s|\))/,
        name + " rolling rectangle");
    }
    module.dispose();
  }
  return { api, file };
}));

let seed = 0x72b081;
const input = Uint8Array.from({ length: 65536 }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
});
for (const [name, depth, taps, bytes, combine, cutoff] of kernels) {
  for (const blocks of [0, 1, 4, 5, 9, 31]) {
    const halo = (taps - 1) * bytes;
    const normal = [19, 1025, 2051, 3075];
    const cases = [4097, 18, 19, 20, 1030, 2051].map(dst => ({ dst, rows: normal }));
    for (let row = 0; row < depth; row++) {
      for (const missing of [0, 1]) {
        const rows = normal.slice();
        rows[row] = input.length - (blocks * 16 + halo) + missing;
        cases.push({ dst: 4097, rows });
      }
    }
    cases.push({ dst: 4097, rows: [1025, 1025, 1025, 1025] });
    const footprint = blocks * 2;
    if (footprint) cases.push({ dst: input.length - footprint + 1, rows: normal });
    for (const { dst, rows } of cases) {
      const expect = input.slice();
      const view = new DataView(expect.buffer);
      let trap = false;
      for (let i = 0; i < blocks; i++) {
        const start = i * 16;
        if (rows.slice(0, depth).some(row => row + start + 16 + halo > expect.length) ||
            dst + 2 * i + 2 > expect.length) {
          trap = true;
          break;
        }
        let mask = 0;
        for (let lane = 0; lane < 16 / bytes; lane++) {
          const values = [];
          for (let row = 0; row < depth; row++) {
            for (let tap = 0; tap < taps; tap++) {
              const at = rows[row] + start + (lane + tap) * bytes;
              values.push(bytes === 1 ? view.getUint8(at) : view.getInt16(at, true));
            }
          }
          if (cutoff(combine(...values))) mask |= 1 << lane;
        }
        view.setUint16(dst + 2 * i, mask, true);
      }
      for (const { api, file } of profiles) {
        const base = api.memory.buffer.byteLength - input.length;
        const memory = new Uint8Array(api.memory.buffer, base);
        memory.set(input);
        const invoke = () => api[name](base + dst, ...rows.map(row => base + row), blocks);
        if (trap) assert.throws(invoke, WebAssembly.RuntimeError, file + " " + name); else invoke();
        assert.deepEqual(memory, expect, file + " " + name + " " + blocks + " blocks with rows " + rows);
      }
    }
  }
}
console.log("Rectangular masks matched the scalar oracle, aliased row updates, and writes before source and destination traps.");
