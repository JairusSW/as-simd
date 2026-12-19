import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const files = process.argv.slice(2);
assert.ok(files.length >= 3, "pass stock, control, and candidate modules");
const multiplierA = 0xbf58476d1ce4e5b9n;
const multiplierB = 0x94d049bb133111ebn;
const wrap = (x) => BigInt.asUintN(64, x);
function hash(x, shift) {
  x = wrap((x ^ (x >> shift)) * multiplierA);
  x = wrap((x ^ (x >> 27n)) * multiplierB);
  return x ^ (x >> shift);
}

const variants = [];
for (const file of files) {
  const bytes = readFileSync(file);
  if (/candidate/.test(file)) {
    const module = b.readBinary(bytes);
    const { value } = b.getExportInfo(module.getExport("relativeHash"));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    assert.match(body, /\(i64\.mul/);
    assert.match(body, /\(i64x2\.mul/);
    module.dispose();
  }
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const page = api.memory.grow(1) * 65536;
  variants.push({ file, api, page });
}

let seed = 0x75a4c2d9;
const data = Uint8Array.from({ length: 65536 }, () => {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
  return seed >>> 24;
});
const layouts = [
  [101, 8207, 0, 1], [101, 8207, 0, 9], [101, 101, 0, 9],
  [101, 102, 0, 9], [102, 101, 0, 9], [101, 8207, 7, 9],
  [101, 8207, -7, 9], [65504, 37, 0, 3], [37, 65504, 0, 3],
  [65520, 65520, 0, 1], [65521, 37, 0, 1], [37, 65521, 0, 1],
];
for (const count of [-65, -1, 0, 1, 19, 63, 64, 255]) {
  const shift = BigInt(count & 63);
  for (const [src, dst, delta, blocks] of layouts) {
    const expected = Buffer.from(data);
    const view = new DataView(expected.buffer, expected.byteOffset, expected.byteLength);
    let trap = false;
    for (let i = 0; i < blocks; i++) {
      const read = src + 16 * i;
      const write = (dst + delta + 16 * i) >>> 0;
      if (read + 16 > data.length || write + 16 > data.length) { trap = true; break; }
      const low = hash(view.getBigUint64(read, true), shift);
      const high = hash(view.getBigUint64(read + 8, true), shift);
      view.setBigUint64(write, low, true);
      view.setBigUint64(write + 8, high, true);
    }
    for (const { file, api, page } of variants) {
      const memory = Buffer.from(api.memory.buffer, page, data.length);
      memory.set(data);
      const label = `${file} shift=${count} src=${src} dst=${dst} delta=${delta} blocks=${blocks}`;
      const run = () => api.relativeHash(page + dst, page + src, page + src - delta, count, blocks);
      if (trap) assert.throws(run, WebAssembly.RuntimeError, label); else run();
      assert.ok(memory.equals(expected), label);
    }
  }
}
console.log("Relative-pointer mixed lanes match the scalar oracle across overlaps, counts, and traps.");
