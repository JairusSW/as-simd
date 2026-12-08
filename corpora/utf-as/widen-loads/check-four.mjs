import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: e } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = e.__pin(e.__new(65536, 1));
  return { e, base };
}));

for (let first = 0x10000; first < 0x110000; first += 4096) {
  const text = String.fromCodePoint(...Array.from({ length: 4096 }, (_, i) => first + i));
  const input = Buffer.from(text);
  const expected = Buffer.from(text, "utf16le");
  for (const { e, base } of modules) {
    const src = base + 3;
    const dst = base + 32773;
    new Uint8Array(e.memory.buffer, src, input.length).set(input);
    assert.equal(e.utf8_to_utf16le(src, input.length, dst), text.length);
    assert.deepEqual(Buffer.from(e.memory.buffer, dst, expected.length), expected);
  }
}

const nearEnd = Buffer.from("𠮷".repeat(64));
for (const [fromEnd, toEnd] of [[77, 1800], [1800, 77], [1800, 1738], [1700, 1736]]) {
  const observations = modules.map(({ e }) => {
    const end = e.memory.buffer.byteLength;
    const region = new Uint8Array(e.memory.buffer, end - 2048, 2048);
    region.fill(0xb9);
    region.set(nearEnd.subarray(0, fromEnd), 2048 - fromEnd);
    let returned, trapped = false;
    try {
      returned = e.utf8_to_utf16le(end - fromEnd, nearEnd.length, end - toEnd);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      trapped = true;
    }
    return { returned, trapped, bytes: region.slice() };
  });
  for (const actual of observations.slice(1)) assert.deepEqual(actual, observations[0]);
}
console.log("All supplementary code points matched Node, with matching overlap and end-of-memory behavior.");
