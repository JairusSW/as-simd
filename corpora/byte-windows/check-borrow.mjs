import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const { instance: { exports: { bounds } } } = await WebAssembly.instantiate(readFileSync(process.argv[2]), {
  env: { abort() { throw new Error("AssemblyScript abort"); } },
});
function verify(a, b, width, laneWidth, mask) {
  for (const signed of [false, true]) {
    let min = 0n, max = 0n;
    for (let shift = 0n; shift < 64n; shift += laneWidth) {
      const x = (a >> shift) & mask, y = (b >> shift) & mask;
      const smaller = signed ? BigInt.asIntN(width, x) < BigInt.asIntN(width, y) : x < y;
      min |= (smaller ? x : y) << shift;
      max |= (smaller ? y : x) << shift;
    }
    for (const shiftMask of [0, 1]) {
      assert.equal(BigInt.asUintN(64, bounds(a, b, width, Number(signed), 0, shiftMask)), min);
      assert.equal(BigInt.asUintN(64, bounds(a, b, width, Number(signed), 1, shiftMask)), max);
    }
  }
}
for (let pair = 0; pair < 65536; pair++) {
  const x = BigInt(pair & 255), y = BigInt(pair >> 8);
  // Neighboring bytes force both borrow-in values and include ties.
  const a = (x << 8n) | (y << 24n) | (x << 40n) | (y << 56n) | 0x00ff000000ff0000n;
  const b = (y << 8n) | (y << 24n) | (x << 40n) | (x << 56n) | 0x000000ff000000ffn;
  verify(a, b, 8, 8n, 255n);
}
let state = 3n;
function next() {
  state = BigInt.asUintN(64, state * 6364136223846793005n + 1442695040888963407n);
  return state;
}
for (const width of [16, 32]) {
  const bits = BigInt(width), mask = (1n << bits) - 1n;
  for (let i = 0; i < 8192; i++) {
    const a = next(), b = next();
    verify(a, b, width, bits, mask);
    verify(a, (b & mask) | (a & ~mask), width, bits, mask);
  }
}
console.log("Borrow extrema match signed and unsigned lanes, including ties and both incoming borrows.");
