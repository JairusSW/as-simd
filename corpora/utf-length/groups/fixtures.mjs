import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = process.argv[2] ?? "build/utf-length-groups/input";
const payloads = process.argv[3] ?? "../json-as/assembly/__benches__/payloads";
mkdirSync(out, { recursive: true });
for (const [name, pattern] of [
  ["ascii", "ASCII input to size as UTF-8. "],
  ["bmp", "ÀＢ犬λ文ßœ"],
  ["supplementary", "🎶漢!"],
  ["crossing", "éÁ文abcd🎶"],
]) {
  // Repeat complete scalars, including any final supplementary character.
  const input = pattern.repeat(Math.floor(32768 / pattern.length));
  writeFileSync(join(out, name + ".utf16le"), Buffer.from(input, "utf16le"));
}
for (const name of ["canada", "twitter"]) {
  const text = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(join(payloads, name + ".min.json")));
  assert.ok(text.length);
  writeFileSync(join(out, name + ".utf16le"), Buffer.from(text, "utf16le"));
}
