import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const out = "build/corpora/frame-blend";
for (const mode of ["auto", "widened-auto"]) {
  const wat = readFileSync(out + "/" + mode + ".wat", "utf8");
  for (const op of ["i8x16.avgr_u", "i16x8.avgr_u"])
    assert.ok(wat.includes(op), mode + " " + op);
}

for (const mode of ["plain", "hand", "auto", "widened", "widened-auto"]) {
  const { instance } = await WebAssembly.instantiate(
    readFileSync(out + "/" + mode + ".wasm"),
  );
  const { memory, blend8, blend16 } = instance.exports;
  memory.grow(5);
  const bytes = new Uint8Array(memory.buffer);
  const a = 257,
    b = a + 65537,
    dst = b + 65537;
  // Exhaust every pair of unsigned bytes in unaligned vectors.
  for (let i = 0; i < 65536; ++i) {
    bytes[a + i] = i >>> 8;
    bytes[b + i] = i & 255;
  }
  blend8(dst, a, b, 4096);
  for (let i = 0; i < 65536; ++i)
    assert.equal(bytes[dst + i], (bytes[a + i] + bytes[b + i] + 1) >>> 1);

  // Exercise every halfword against values near both limits and its complement.
  const words = new DataView(memory.buffer);
  for (const rhs of [0, 1, 32767, 32768, 65534, 65535, -1]) {
    for (let start = 0; start < 65536; start += 32768) {
      for (let i = 0; i < 32768; ++i) {
        const value = start + i;
        words.setUint16(a + 2 * i, value, true);
        words.setUint16(b + 2 * i, rhs < 0 ? 65535 - value : rhs, true);
      }
      blend16(dst, a, b, 4096);
      for (let i = 0; i < 32768; ++i) {
        const value = start + i;
        const expected = (value + (rhs < 0 ? 65535 - value : rhs) + 1) >>> 1;
        assert.equal(words.getUint16(dst + 2 * i, true), expected);
      }
    }
  }
}
console.log("Rounded averages matched the widened arithmetic oracle.");
