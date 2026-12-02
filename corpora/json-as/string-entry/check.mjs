import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

for (const [mode, lanes] of [
  ["swar", 4],
  ["vector", 8],
]) {
  const binary = readFileSync("build/corpora/string-entry-" + mode + ".wasm");
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(binary);
  const base = api.memory.grow(1) * 65536 + 1;
  const memory = new DataView(api.memory.buffer);
  for (let pos = 0; pos < lanes; pos++) {
    for (let i = 0; i < lanes; i++)
      memory.setUint16(base + 2 * i, i & 1 ? 0x8022 : 0x805c, true);
    for (let code = 0; code <= 0xffff; code++) {
      memory.setUint16(base + 2 * pos, code, true);
      const event = code < 32 || code === 34 || code === 92;
      assert.equal(api.entryOffset(base), 2 * (event ? pos : lanes));
    }
  }
  for (let i = 0; i < lanes; i++)
    memory.setUint16(base + 2 * i, i & 1 ? 93 : 92, true);
  assert.equal(api.entryOffset(base), 0);
}
console.log(
  "Both entry probes matched the scalar predicate for every UTF-16 code unit in every lane.",
);
