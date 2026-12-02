import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
for (const variant of ["plain", "auto", "control", "hand"]) {
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(
    readFileSync("build/corpora/lane-magnitude/" + variant + ".wasm"),
  );
  const p = e.memory.grow(1) * 65536;
  const bytes = new Uint8Array(e.memory.buffer, p, 1024);
  for (const [name, width] of [
    ["gradients", 8],
    ["pcm", 16],
    ["coefficients", 32],
    ["wideCoefficients", 64],
  ]) {
    const size = width / 8,
      limit = 1n << BigInt(width - 1);
    const samples = [-limit, -limit + 1n, -1n, 0n, 1n, limit - 1n];
    for (const dst of [1, 4, 507]) {
      for (let i = 0; i < bytes.length; i++) bytes[i] = i * 13;
      const dv = new DataView(bytes.buffer, p);
      const get = width === 64 ? "getBigInt64" : "getInt" + width;
      const set = width === 64 ? "setBigInt64" : "setInt" + width;
      const write = (view, addr, n) =>
        view[set](addr, width === 64 ? n : Number(n), true);
      for (let j = 0; j < samples.length; j++)
        write(dv, 1 + size * j, samples[j]);
      const expected = bytes.slice(),
        out = new DataView(expected.buffer);
      for (let i = 0; i < 23; i++) {
        const lanes = [];
        for (let j = 0; j < 16; j += size) {
          const x = BigInt(out[get](1 + 16 * i + j, true));
          lanes.push(BigInt.asIntN(width, x < 0n ? -x : x));
        }
        lanes.forEach((x, j) => write(out, dst + i * 16 + j * size, x));
      }
      e[name](p + dst, p + 1, 23);
      assert.deepEqual(bytes, expected);
    }
  }
}
