import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";

const [control, automatic] = process.argv.slice(2);
assert.ok(control && automatic, "Pass the control and automatic Wasm modules.");
const apis = [];
for (const [index, path] of [control, automatic].entries()) {
  const bytes = readFileSync(path);
  const module = b.readBinary(bytes);
  try {
    const text = module.emitText();
    for (const [original, optimized] of [
      [/i32x4\.gt_u|i32x4\.lt_u/, /f32x4\.ne/],
      [/i64x2\.ge_s|i64x2\.le_s/, /f64x2\.eq/],
    ]) {
      assert.match(text, index ? optimized : original, path);
      assert.doesNotMatch(text, index ? original : optimized, path);
    }
  } finally {
    module.dispose();
  }
  apis.push((await WebAssembly.instantiate(bytes, { env: { abort() { throw new Error("AssemblyScript abort"); } } })).instance.exports);
}

const blocks = 512;
for (const [width, inf, quiet] of [
  [32, 0x7f800000n, 0x7fc00000n],
  [64, 0x7ff0000000000000n, 0x7ff8000000000000n],
]) {
  const sign = 1n << BigInt(width - 1);
  const stride = width / 8;
  const edges = [0n, sign, 1n, sign | 1n, inf - 1n, sign | (inf - 1n),
    inf, sign | inf, inf + 1n, sign | (inf + 1n), quiet, sign | (quiet + 12345n)];
  for (const api of apis) {
    const src = api.memory.grow(1) * 65536 + 1;
    const dst = src + blocks * 16 + 2;
    const memory = new DataView(api.memory.buffer);
    const write = width === 32
      ? (at, bits) => memory.setUint32(at, Number(bits), true)
      : (at, bits) => memory.setBigUint64(at, bits, true);
    const read = width === 32
      ? at => BigInt(memory.getUint32(at, true))
      : at => memory.getBigUint64(at, true);
    for (let offset = 0; offset < blocks * 16; offset += stride) {
      const lane = offset / stride;
      const bits = edges[lane] ?? BigInt.asUintN(width, 0x9e3779b97f4a7c15n * BigInt(lane + 1));
      write(src + offset, bits);
    }
    api[`magnitudeF${width}`](dst, src, blocks);
    for (let offset = 0; offset < blocks * 16; offset += stride) {
      const magnitude = read(src + offset) & (sign - 1n);
      assert.equal(read(dst + offset), magnitude > inf ? quiet : magnitude);
    }
  }
}
console.log("Plain AssemblyScript FP32 and FP64 NaN normalization matched the bitwise oracle.");
