import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const [dir] = process.argv.slice(2);
const candidates = ["control", "three", "reload", "auto", "combined"];
const modules = await Promise.all(candidates.map(async name => {
  const wasm = readFileSync(join(dir, name + ".wasm"));
  const { instance } = await WebAssembly.instantiate(wasm, {
    env: { abort() { throw Error("abort"); } },
  });
  const e = instance.exports;
  const base = e.memory.grow(1) * 65536;
  return { e, base };
}));

const points = Array.from({ length: 0x10000 - 0x800 }, (_, offset) => offset + 0x800)
  .filter(cp => cp < 0xd800 || cp >= 0xe000);
for (let i = 0; i < points.length; i += 1024) {
  const text = String.fromCodePoint(...points.slice(i, i + 1024));
  for (const prefix of ["", "ASCII title: ", "🚀…"]) {
    const data = Buffer.from(prefix + text);
    const expected = Buffer.from(prefix + text, "utf16le");
    for (const { e, base } of modules) {
      const src = base + 3;
      const dst = base + 4097;
      new Uint8Array(e.memory.buffer, src, data.length).set(data);
      assert.equal(e.utf8_to_utf16le(src, data.length, dst) * 2, expected.length);
      assert.deepEqual(Buffer.from(e.memory.buffer, dst, expected.length), expected);
    }
  }
}

const data = Buffer.from("漢字中文。".repeat(15));
for (const [srcFromEnd, dstFromEnd] of [[77, 3000], [3091, 29], [3100, 3099], [2900, 2904], [3099, 2900]]) {
  for (const byte of [0x80, 0xc0, 0xe0, 0xef, 0xf5, 0xff]) {
    data[61] = byte;
    const output = modules.map(({ e }) => {
      const end = e.memory.buffer.byteLength;
      const region = new Uint8Array(e.memory.buffer, end - 4096, 4096);
      region.fill(0xae);
      region.set(data.subarray(0, srcFromEnd), 4096 - srcFromEnd);
      let value, trapped = false;
      try {
        value = e.utf8_to_utf16le(end - srcFromEnd, data.length, end - dstFromEnd);
      } catch (error) {
        assert.ok(error instanceof WebAssembly.RuntimeError);
        trapped = true;
      }
      return { value, trapped, bytes: region.slice() };
    });
    for (const result of output.slice(1)) assert.deepEqual(result, output[0]);
  }
}
console.log("Three-byte code points, mixed prefixes, overlap and trap behavior matched.");
