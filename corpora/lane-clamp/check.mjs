import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const variant of ["plain", "auto", "control", "hand"]) {
  const {
    instance: { exports: e },
  } = await WebAssembly.instantiate(
    readFileSync("build/corpora/lane-clamp/" + variant + ".wasm"),
  );
  const page = e.memory.grow(1) * 65536;
  const memory = new Uint8Array(e.memory.buffer, page);
  const rows = [
    ["videoLevels", 1, 16, 235],
    ["pcmLimiter", 2, -18000, 18000],
    ["coordinates", 4, -1000000, 1000000],
  ];
  for (const [name, bytes, lo, hi] of rows) {
    const get = ["", "getUint8", "getInt16", "", "getInt32"][bytes];
    const set = get.replace("get", "set");
    for (const offset of [0, 1, 9, 32, 513]) {
      for (let i = 0; i < 1024; i++) memory[i] = (i * 61) ^ (i >> 2);
      const expected = memory.slice(0, 1024);
      const view = new DataView(expected.buffer);
      for (let block = 0; block < 23; block++) {
        const src = 1 + block * 16;
        const values = [];
        for (let i = 0; i < 16; i += bytes)
          values.push(Math.min(hi, Math.max(lo, view[get](src + i, true))));
        values.forEach((v, i) =>
          view[set](offset + block * 16 + i * bytes, v, true),
        );
      }
      e[name](page + offset, page + 1, 23);
      assert.deepEqual(memory.slice(0, 1024), expected);
    }
  }
}
