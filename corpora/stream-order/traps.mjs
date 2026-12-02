import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = [];
for (const path of ["stream-order", "index-native"]) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(
    readFileSync("build/corpora/" + path + ".wasm"),
  );
  api.memory.grow(1);
  variants.push(api);
}
for (const name of Object.keys(variants[0]).filter(
  (n) => typeof variants[0][n] === "function",
)) {
  for (const nearEnd of [0, 1, 2]) {
    const result = variants.map((api) => {
      const size = api.memory.buffer.byteLength;
      const region = new Uint8Array(api.memory.buffer, size - 512, 512);
      for (let i = 0; i < region.length; i++) region[i] = (i * 11 + 19) & 255;
      const addresses = [size - 512, size - 384, size - 256];
      addresses[nearEnd] = size - 40;
      let trapped = false;
      try {
        api[name](...addresses, 7);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { trapped, bytes: region.slice() };
    });
    assert.deepEqual(
      result[0],
      result[1],
      name + " end-of-memory argument " + nearEnd,
    );
  }
}
console.log(
  "Early loads preserve traps and all preceding writes at span boundaries.",
);
