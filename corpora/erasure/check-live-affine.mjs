import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async file =>
  (await WebAssembly.instantiate(readFileSync(file))).instance.exports));
const double = byte => (byte << 1) ^ (byte & 128 ? 0x11d : 0);
const word = bytes => bytes.reduce((value, byte, i) => value | (BigInt(byte) << BigInt(i * 8)), 0n);

for (let i = 0; i < 256; i++) {
  const bytes = Array.from({ length: 8 }, (_, lane) => (i * 43 + lane * 63) & 255);
  const doubled = bytes.map(double);
  const quadrupled = doubled.map(double);
  const expected = word(doubled.map((byte, lane) => byte ^ quadrupled[lane] ^ double(quadrupled[lane]) ^ 101));
  for (const api of variants) {
    const returned = api.biasedProduct(17, word(bytes));
    assert.equal(BigInt.asUintN(64, returned), word(quadrupled));
    assert.equal(new DataView(api.memory.buffer).getBigUint64(17, true), expected);
  }
}
