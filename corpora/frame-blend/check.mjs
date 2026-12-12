import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [out = "build/corpora/frame-blend", kind] = process.argv.slice(2);
const signedFloor = kind === "signed-floor";
const signed = kind === "signed" || signedFloor;
for (const mode of signed ? ["auto"] : ["auto", "widened-auto"]) {
  const wat = readFileSync(out + "/" + mode + ".wat", "utf8");
  for (const op of ["i8x16.avgr_u", "i16x8.avgr_u"])
    assert.ok(wat.includes(op), mode + " " + op);
}

if (kind === "signed") assert.doesNotMatch(readFileSync(out + "/floor.wat", "utf8"), /\.avgr_u/);

const modes = signedFloor ? ["plain", "hand", "shift", "auto"] : signed ? ["plain", "hand", "shift", "auto", "floor"] :
  ["plain", "hand", "auto", "widened", "widened-auto"];
for (const mode of modes) {
  const { instance } = await WebAssembly.instantiate(
    readFileSync(out + "/" + mode + ".wasm"),
    { env: { abort() { throw new Error("unexpected AssemblyScript abort"); } } },
  );
  const { memory, blend8, blend16 } = instance.exports;
  memory.grow(5);
  const bytes = new Uint8Array(memory.buffer);
  const a = 257,
    b = a + 65537,
    dst = b + 65537;
  const rounding = signedFloor || mode === "floor" ? 0 : 1;
  const average = (x, y) => (x + y + rounding) >> 1;
  const samples = signed ? new Int8Array(memory.buffer) : bytes;
  // Exhaust every byte pair in unaligned vectors.
  for (let i = 0; i < 65536; ++i) {
    bytes[a + i] = i >>> 8;
    bytes[b + i] = i & 255;
  }
  blend8(dst, a, b, 4096);
  for (let i = 0; i < 65536; ++i)
    assert.equal(samples[dst + i], average(samples[a + i], samples[b + i]));

  // Exercise every halfword against values near both limits and its complement.
  const words = new DataView(memory.buffer);
  const sample = signed ? offset => words.getInt16(offset, true) : offset => words.getUint16(offset, true);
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
        assert.equal(sample(dst + 2 * i), average(sample(a + 2 * i), sample(b + 2 * i)));
      }
    }
  }
}
console.log("Rounded averages matched the widened arithmetic oracle.");
