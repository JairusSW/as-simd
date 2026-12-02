import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const {
  instance: { exports: api },
} = await WebAssembly.instantiate(
  readFileSync("build/corpora/decimal-block.wasm"),
);
api.memory.grow(1);
const view = new DataView(api.memory.buffer);
const p = 3;
for (let lane = 0; lane < 8; lane++) {
  for (let i = 0; i < 8; i++) view.setUint16(p + 2 * i, 49 + i, true);
  for (let code = 0; code < 65536; code++) {
    view.setUint16(p + 2 * lane, code, true);
    const expected =
      code >= 48 && code <= 57
        ? 12345678 + (code - 49 - lane) * 10 ** (7 - lane)
        : 0xffffffff;
    assert.equal(api.decimalBlock(p) >>> 0, expected);
  }
}
