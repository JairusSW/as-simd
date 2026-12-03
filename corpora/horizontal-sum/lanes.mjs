import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const dir = "build/corpora/horizontal-sum/";
const variants = await Promise.all(
  ["plain", "auto", "hand", "direct"].map(async (mode) => {
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(
      readFileSync(dir + "lanes-" + mode + ".wasm"),
    );
    api.memory.grow(1);
    return api;
  }),
);
for (const pattern of ["random", 0x80, 0xff, 0x7f]) {
  const bytes = Uint8Array.from({ length: 65536 }, (_, i) =>
    pattern === "random" ? i * 113 + (i >> 2) * 43 : pattern,
  );
  const view = new DataView(bytes.buffer);
  for (const api of variants) new Uint8Array(api.memory.buffer).set(bytes);
  for (const [name, size, read] of [
    ["luma", 1, "getUint8"],
    ["quantized", 1, "getInt8"],
    ["depth", 2, "getUint16"],
    ["pcm", 2, "getInt16"],
    ["timestampDeltas", 8, "getBigInt64"],
  ]) {
    for (const n of [0, 1, 3, 4, 5, 15, 16, 17, 4095]) {
      let total = 0n;
      for (let i = 3; i < 3 + n * 16; i += size)
        total += BigInt(view[read](i, true));
      for (const api of variants)
        assert.equal(
          BigInt(api[name](3, n)),
          BigInt.asIntN(size === 8 ? 64 : 32, total),
        );
    }
    for (const api of variants)
      assert.throws(() => api[name](65521, 1), WebAssembly.RuntimeError);
  }
}
console.log(
  "Signed and unsigned reductions matched the BigInt oracle for every width, including wrapped totals.",
);
