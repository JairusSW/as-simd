import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const special = [0, 0x80000000, 1, 0x80000001, 0x7f800000, 0xff800000, 0x7f800001, 0xffc0abcd];
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  const at = api.memory.grow(1) * 65536;
  const view = new DataView(api.memory.buffer, at);
  for (let i = 0; i < 96; i++) {
    view.setUint32(i * 4, special[i % special.length], true);
    view.setUint32(480 + i * 4, i & 1 ? 0 : 0x80000000, true);
  }
  for (const name of ["rectify", "copyPolarity"]) {
    api[name](at + 1024, at, at + 480, 24);
    for (let i = 0; i < 96; i++) {
      const sign = name === "copyPolarity" && !(i & 1) ? 0x80000000 : 0;
      assert.equal(view.getUint32(1024 + i * 4, true), (special[i % special.length] & 0x7fffffff) + sign);
    }
  }
}
