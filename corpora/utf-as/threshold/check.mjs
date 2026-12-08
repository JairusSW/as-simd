import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const parityOnly = process.argv.includes("--parity-only");
const files = process.argv.slice(2).filter(arg => arg !== "--parity-only");
assert.ok(files.length >= 2);
if (!parityOnly) {
  assert.equal(files.length, 7);
  for (const [i, path] of files.entries()) {
    const wat = readFileSync(path.replace(".wasm", ".wat"), "utf8");
    assert.equal(
      (wat.match(/i8x16\.sub_sat_u/g) ?? []).length,
      i === 0 ? 4 : 1,
      path,
    );
  }
}
const variants = await Promise.all(
  files.map(async (path) => {
    const {
      instance: { exports: e },
    } = await WebAssembly.instantiate(readFileSync(path), {
      env: {
        abort() {
          throw Error("AssemblyScript abort");
        },
      },
    });
    return { e, base: e.__pin(e.__new(16384, 1)) };
  }),
);
const seeds = [
  Buffer.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ".repeat(12)),
  Buffer.from("Здравствуй! 你好世界! 🎵 Hello, mixed text. ".repeat(8)),
  Buffer.from("abc 🎵 деф 🇬🇧".repeat(18)),
  ...(parityOnly ? [
    Buffer.from("𐐷🎵🚀𠮷𝄞a🎵é中𐐷b🚀ø好𝄞".repeat(12)),
    Buffer.from("𐐷🎵🚀𠮷𝄞".repeat(19)),
    Buffer.from("世界漢字中文東京京都。".repeat(10)),
    Buffer.from("ПриветмирЗдравствуй".repeat(10)),
  ] : []),
];
function observe(input, shift, destination, { e, base }) {
  const mem = new Uint8Array(e.memory.buffer);
  const src = base + shift;
  const dst = base + destination;
  mem.fill(0x79, base, base + 4000);
  mem.set(input, src);
  const out = e.utf8_to_utf16le(src, input.length, dst);
  return [out, mem.slice(base, base + 4000)];
}
for (const source of seeds) {
  for (const position of [
    0, 1, 15, 16, 31, 32, 47, 48, 62, 63, 64, 80, 127, 128,
  ]) {
    for (let byte = 0; byte < 256; byte++) {
      const input = Buffer.from(source);
      input[position] = byte;
      for (const dst of [1024, 5]) {
        const expected = observe(input, 3, dst, variants[0]);
        for (const v of variants.slice(1))
          assert.deepEqual(
            observe(input, 3, dst, v),
            expected,
            "position " + position + ", byte " + byte + ", dst " + dst,
          );
      }
    }
  }
}
console.log(
  "All decoder builds agreed on malformed bytes, chunk boundaries, and overlapping output.",
);
