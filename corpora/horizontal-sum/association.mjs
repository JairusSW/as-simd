import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const mode of ["plain", "off", "auto", "grouped"]) {
  const bytes = readFileSync("build/corpora/horizontal-sum/assoc-" + mode + ".wasm");
  const { instance: { exports: api } } = await WebAssembly.instantiate(bytes);
  api.memory.grow(1);
  const data = new DataView(api.memory.buffer);
  for (let i = 0; i < 8192; i++) data.setUint8(i, i * 37 + (i >>> 3));
  for (const n of [0, 1, 3, 4, 5, 31, 256]) {
    let counters = 0x7fffffffn, correlation = counters;
    for (let i = 0; i < 16 * n; i += 4)
      counters += BigInt(data.getInt32(3 + i, true));
    for (let i = 0; i < 16 * n; i += 2)
      correlation += BigInt(data.getInt16(3 + i, true)) * BigInt(data.getInt16(13 + i, true));
    assert.equal(api.counters(3, n), Number(BigInt.asIntN(32, counters)));
    assert.equal(api.correlation(0, 3, 13, n), Number(BigInt.asIntN(32, correlation)));
  }
  assert.throws(() => api.counters(data.byteLength - 15, 1), WebAssembly.RuntimeError);
}
console.log("Chained and grouped counters and PCM correlations matched the seeded BigInt oracle.");
