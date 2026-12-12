import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const pairs = 65536;
const span = pairs * 2;
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const src = api.__pin(api.__new(span + 1, 1)) + 1;
  const dst = api.__pin(api.__new(span + 3, 1)) + 3;
  let mem = new DataView(api.memory.buffer);
  for (let i = 0; i < pairs; i++) {
    mem.setUint8(src + i * 2, i);
    mem.setUint8(src + i * 2 + 1, i >>> 8);
  }
  const filters = {
    stereoDifference: [true, [1, -1]],
    pixelGradient: [false, [64, -64]],
    stereoSum: [true, [1, 1]],
    stereoMidSide: [true, [1, 1, 1, -1]],
    interpolateLuma: [false, [48, 16]],
  };
  const kernels = Object.keys(api).filter(name => !name.startsWith("__") && typeof api[name] === "function");
  assert.ok(kernels.length > 0);
  for (const name of kernels) {
    const [signed, weights] = filters[name];
    api[name](dst, src, 0, span / 16);
    mem = new DataView(api.memory.buffer);
    for (let i = 0; i < span; i += 2) {
      const a = signed ? mem.getInt8(src + i) : mem.getUint8(src + i);
      const b = signed ? mem.getInt8(src + i + 1) : mem.getUint8(src + i + 1);
      assert.equal(mem.getInt16(dst + i, true), a * weights[i % weights.length] + b * weights[(i + 1) % weights.length],
        `${name} pair ${i / 2}`);
    }
  }
}
console.log("Signed byte filters matched every input pair.");
