import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const texts = [
  "",
  "Canada".repeat(8192),
  "éÁ文abcd🎶".repeat(2200),
  ("é".repeat(1023) + "🎶").repeat(8),
  ("𐐷".repeat(300) + "\ud800" + "ç".repeat(70)),
  ("𐐷".repeat(300) + "\udc00" + "👨".repeat(300)),
];
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(4) * 65536;
  for (const text of texts) {
    const input = Buffer.from(text, "utf16le");
    new Uint8Array(api.memory.buffer, base + 3, input.length).set(input);
    for (const terminated of [0, 1]) {
      assert.equal(api.byteLength(base + 3, text.length, terminated),
        Buffer.byteLength(text, "utf8") + terminated, path);
    }
  }
}
console.log("The installed UTF8 byte-length API matched valid, terminated, and WTF-8 sizing cases.");
