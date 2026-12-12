import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { lateRuns } from "../late-runs.mjs";

const modules = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: e } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const base = e.__pin(e.__new(262144, 1));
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

for (const text of lateRuns.values()) {
  const source = Buffer.from(text);
  const expected = Buffer.from(text, "utf16le");
  for (const { e, base } of modules) {
    const src = base + 3;
    const dst = base + 65537;
    new Uint8Array(e.memory.buffer, src, source.length).set(source);
    assert.equal(e.utf8_to_utf16le(src, source.length, dst), text.length);
    assert.deepEqual(Buffer.from(e.memory.buffer, dst, expected.length), expected);
  }
  const first = source.findIndex(byte => byte >= 0xf0);
  const malformed = [0, 16, 60, 61, 64, 119, 120, 124, 127, 128, 180, 239, 240].map(offset => [offset, [0xf5]]);
  for (const offset of [0, 28, 48, 52, 56, 60, 116, 120, 124, 172, 236, 240]) {
    malformed.push([offset, [0xf0, 0x80, 0x80, 0x80]], [offset, [0xf4, 0x90, 0x80, 0x80]]);
  }
  for (const [offset, replacement] of malformed) {
    const input = Buffer.from(source);
    input.set(replacement, first + offset);
    const pairs = modules.map(({ e, base }) => {
      const src = base + 3;
      const dst = base + 65537;
      new Uint8Array(e.memory.buffer, src, input.length).set(input);
      const output = new Uint8Array(e.memory.buffer, dst, input.length * 2);
      output.fill(0xb9);
      return [e.utf8_to_utf16le(src, input.length, dst), output.slice()];
    });
    for (const actual of pairs.slice(1)) assert.deepEqual(actual, pairs[0]);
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
console.log("Supplementary code points and late runs matched Node, with identical errors, overlap and end-of-memory behavior.");
