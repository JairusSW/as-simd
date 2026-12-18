import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const names = ["configurableHash", "shiftedFingerprint"];
const multiplierA = 0xbf58476d1ce4e5b9n, multiplierB = 0x94d049bb133111ebn;
const wrap = n => BigInt.asUintN(64, n);
function reference(name, x, shift) {
  if (name === "configurableHash") {
    const first = wrap((x ^ (x >> shift)) * multiplierA);
    const second = wrap((first ^ (first >> 27n)) * multiplierB);
    return second ^ (second >> shift);
  }
  const coarse = wrap((BigInt.asIntN(64, x) >> shift) * multiplierA);
  return wrap((coarse ^ (coarse << shift)) * multiplierB);
}

let state = 0x358fec67;
const data = Uint8Array.from({ length: 65536 }, () => {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  return state >>> 24;
});
const variants = [];
for (const file of process.argv.slice(2)) {
  const bytes = readFileSync(file);
  const schedule = /(?:^|\/)(mixed|gp)\.wasm$/.exec(file)?.[1];
  if (schedule) {
    const module = b.readBinary(bytes);
    for (const name of names) {
      const { value } = b.getExportInfo(module.getExport(name));
      const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
      assert.ok(body.includes("(i64.mul") && /\(i64\.(?:shl|shr_[su])/.test(body), `${file}: ${name} has a GP shift and multiply`);
      if (schedule === "mixed") assert.ok(body.includes("(i64x2.mul"), `${file}: ${name} also has a SIMD multiply`);
    }
    module.dispose();
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  variants.push({ file, api, base });
}
assert.ok(variants.length >= 2);
for (const name of names) for (const count of [-2147483648, -65, -1, 0, 1, 19, 32, 63, 64, 65, 255]) {
  const shift = BigInt(count & 63);
  for (const blocks of [0, 1, 3, 4, 5, 31, 32, 33, 129]) {
    const last = data.length - 16 * blocks;
    const cases = [[13, 8207], [13, 13], [13, 12], [13, 14], [last, 37], [last + 1, 37], [137, last + 1]];
    for (const [src, dst] of cases) {
      const expected = Buffer.from(data);
      const view = new DataView(expected.buffer, expected.byteOffset, expected.byteLength);
      let trap = false;
      for (let i = 0; i < blocks; ++i) {
        const offset = i * 16;
        if (src + offset + 16 > data.length || dst + offset + 16 > data.length) {
          trap = true;
          break;
        }
        const low = reference(name, view.getBigUint64(src + offset, true), shift);
        const high = reference(name, view.getBigUint64(src + offset + 8, true), shift);
        view.setBigUint64(dst + offset, low, true);
        view.setBigUint64(dst + offset + 8, high, true);
      }
      for (const { file, api, base } of variants) {
        const memory = Buffer.from(api.memory.buffer, base, data.length);
        memory.set(data);
        const label = `${file} ${name} shift=${count} blocks=${blocks} src=${src} dst=${dst}`;
        const run = () => api[name](base + dst, base + src, count, blocks);
        if (trap) assert.throws(run, WebAssembly.RuntimeError, label); else run();
        assert.ok(memory.equals(expected), label);
      }
    }
  }
}
console.log("Runtime shift chains match the scalar oracle for masked counts, overlapping spans, and trapping writes.");
