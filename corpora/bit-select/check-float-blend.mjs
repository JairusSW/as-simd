import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [fixture, ...paths] = process.argv.slice(2);
const size = 65536 * 2;
const second = size + 16;
const output = 2 * size + 32;
const payload = Buffer.alloc(2 * size + 16);
for (let lane = 0; lane < 65536; ++lane) {
  payload.writeUInt16LE(lane, 2 * lane);
  payload.writeUInt16LE((lane * 1889 + 33569) & 65535, second + 2 * lane);
}
writeFileSync(fixture, payload);

const kernels = [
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
      assert.match(text, /i16x8\.avgr_u/, name);
      assert.doesNotMatch(text, /f32x4\.|i32x4\.extend_(low|high)_i16x8/, name);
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
    for (let residue = 0; residue < 8; ++residue) {
      for (let i = 0; i < size; i += 2)
        data.setUint16(c + i, (payload.readUInt16LE(second + i) & ~7) | residue, true);
      for (const [name, signed, weight, denom] of kernels) {
        const read = signed ? "getInt16" : "getUint16";
        api[name](base + dst, base + a, base + c, size / 16);
        for (let i = 0; i < size; i += 2) {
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
console.log("Signed and unsigned packed blends matched every halfword and all eight low-bit patterns at both alignments.");
