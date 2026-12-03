import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(
  [
    "plain",
    "x64",
    "auto",
    "portable",
    "portable-off",
    "compare",
    "lookup",
    "compare4",
    "lookup4",
  ].map(async (name) => {
    const path = "build/corpora/packed-length/" + name + ".wasm";
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(readFileSync(path));
    const base = api.memory.grow(2) * 65536;
    return { api, base };
  }),
);
const input = new Uint8Array(65536);
for (let value = 0; value < 258; value++) {
  for (let i = 0; i < input.length; i++)
    input[i] =
      value === 256
        ? i * 197
        : value === 257
          ? i < 8192
            ? 65
            : i >>> 4
          : value;
  for (const { api, base } of variants)
    new Uint8Array(api.memory.buffer, base + 3, input.length).set(input);
  let expected = 0,
    previous = 0;
  for (const length of [
    0, 1, 15, 16, 17, 63, 64, 65, 2016, 2031, 2032, 2033, 2048, 4064, 65536,
  ]) {
    for (let i = previous; i < length; i++)
      expected +=
        1 - Number((input[i] & 192) === 128) + Number((input[i] & 248) === 240);
    for (const { api, base } of variants)
      assert.equal(
        api.utf16_length_from_utf8(base + 3, length),
        expected,
        value + "/" + length,
      );
    previous = length;
  }
}
console.log(
  "All nine UTF length modules matched the byte oracle across 3,870 inputs.",
);
