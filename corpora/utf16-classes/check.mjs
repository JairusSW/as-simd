import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const predicates = {
  jsonEscapes: (x) => x < 32 || x === 34 || x === 92,
  jsonWhitespace: (x) => [9, 10, 13, 32].includes(x),
  hexDigits: (x) =>
    (x >= 48 && x <= 57) || (x >= 65 && x <= 70) || (x >= 97 && x <= 102),
};
for (const path of process.argv.slice(2)) {
  const { instance } = await WebAssembly.instantiate(readFileSync(path));
  const api = instance.exports;
  api.memory.grow(1);
  const words = new Uint16Array(api.memory.buffer, 2, 24);
  for (let value = 0; value <= 65535; value++) {
    words.fill(0x8080);
    words[value & 7] = value;
    words[8 + ((value >> 3) & 7)] = value;
    words[16 + ((value >> 6) & 7)] = value;
    for (const [name, match] of Object.entries(predicates)) {
      assert.equal(api[name](2, 3), match(value) ? 3 : 0);
    }
  }
  for (const name of Object.keys(predicates))
    assert.equal(api[name](api.memory.buffer.byteLength, 0), 0);
  console.log(
    path +
      " matched all 65536 code units across both packed halves and the tail",
  );
}
