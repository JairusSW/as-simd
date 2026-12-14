import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [baseline, optimized, longFixture] = process.argv.slice(2);
const modules = [];
for (const file of [baseline, optimized]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  modules.push(api);
}

const samples = [];
for (const length of [15, 16, 17, 31, 32, 33, 47, 48, 49, 63, 64, 65, 127, 128, 129, 255]) {
  for (const event of ["\\\\", '\\"', "\\u2028", "é", "🚀", "\u0000", "\n", '"', "\\x"]) {
    const value = "a".repeat(length) + event + "a".repeat(160 - length % 16);
    samples.push(`{"s":"${value}"}`, `["${value}",true]`);
  }
}
for (const text of samples) {
  let valid = 1;
  try { JSON.parse(text); } catch { valid = 0; }
  for (const api of modules) {
    const bytes = Buffer.from(text, "utf16le");
    const ptr = api.__pin(api.__new(bytes.length, 2));
    new Uint8Array(api.memory.buffer, ptr, bytes.length).set(bytes);
    assert.equal(api.validate(ptr), valid, JSON.stringify(text));
    api.__unpin(ptr);
  }
}
if (longFixture) {
  const long = Array.from({ length: 512 }, (_, i) => ({ name: `field-${i}`, value: "abcdef".repeat(128 + (i % 12)) }));
  writeFileSync(longFixture, JSON.stringify(long));
}
console.log(`${samples.length} complete JSON documents matched JSON.parse, including malformed string events.`);
