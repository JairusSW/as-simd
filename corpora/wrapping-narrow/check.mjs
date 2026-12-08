import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import binaryen from "assemblyscript/binaryen";

const files = process.argv.slice(2);
assert.equal(files.length, 5);
for (const [i, file] of files.entries()) {
  const bytes = readFileSync(file);
  const module = binaryen.readBinary(bytes);
  const wat = module.emitText();
  module.dispose();
  assert.equal(/\.narrow_i(?:16|32)x/.test(wat), i < 2, file);
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(bytes, {
    env: {
      abort() {
        throw Error("AssemblyScript abort");
      },
    },
  });
  const base = api.memory.grow(1) * 65536;
  const end = api.memory.buffer.byteLength;
  const mem = new Uint8Array(api.memory.buffer);
  const data = new DataView(api.memory.buffer);
  for (const name of ["pcmAffine", "colorPredictor", "coefficientTags"]) {
    const cases = [
      [base + 41, base + 3, base + 24, 16],
      [base + 2, base + 3, base + 24, 16],
      [base + 1, base + 1, base + 33, 16],
      [base + 33, base + 1, base + 33, 16],
      [base + 3, base + 2, end - 56, 16],
      [end - 55, base + 2, base + 13, 16],
    ];
    for (const [dst, a, b, blocks] of cases) {
      for (let j = 0; j < 512; j++) {
        mem[base + j] = (j * 17 + (j >>> 2) * 211) & 255;
        mem[end - 512 + j] = (j * 7 + (j >>> 2) * 231) & 255;
      }
      const bytes = Buffer.from(mem.subarray(base, end));
      const oracle = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
      let trap = false;
      for (let j = 0; j < blocks; j++) {
        const ap = a + 16 * j,
          bp = b + 16 * j,
          dp = dst + 16 * j;
        if (Math.max(ap, bp, dp) > end - 16) {
          trap = true;
          break;
        }
        const step = name === "colorPredictor" ? 1 : 2;
        const values = Array.from({ length: 16 / step }, (_, lane) => {
          const offs = lane * step;
          if (step === 1)
            return (
              oracle.getUint8(ap - base + offs) -
              oracle.getUint8(bp - base + offs) +
              (lane < 8 ? 7 : 241)
            );
          const x = oracle.getUint16(ap - base + offs, true);
          const y = oracle.getUint16(bp - base + offs, true);
          return name === "pcmAffine" ? y - 17 * x : (x * y) ^ 0x5963;
        });
        for (const [lane, value] of values.entries()) {
          if (step === 1) oracle.setUint8(dp - base + lane, value);
          else oracle.setUint16(dp - base + 2 * lane, value, true);
        }
      }
      const call = () => api[name](dst, a, b, blocks);
      if (trap) assert.throws(call, WebAssembly.RuntimeError);
      else call();
      assert.deepEqual(
        mem.subarray(base, end),
        new Uint8Array(bytes),
        file + " " + name,
      );
    }
  }
}
console.log(
  "Wrapping SIMD kernels matched the scalar oracle on aliases and partial progress after traps.",
);
