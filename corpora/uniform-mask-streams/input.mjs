import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const [out, bytes, fixture] = process.argv.slice(2);
const length = Number(bytes);
assert.ok(Number.isSafeInteger(length) && length >= 16 && length % 16 === 0);
assert.ok(fixture === "dense" || length >= 65536 && length % 4096 === 0);
assert.ok(["sparse", "alternating", "dense", "left-sparse", "left-saturated", "right-saturated"].includes(fixture));
const input = new Uint8Array(3 * length + 32);
const noise = new Uint8Array(4096);
let state = 0x65a4df13;
for (let i = 0; i < noise.length; i++) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  noise[i] = state;
}
for (let i = 0; i < input.length; i++) input[i] = noise[i & 4095];
const mask = fixture.startsWith("left-") ? input.subarray(0, length) : input.subarray(length + 16, 2 * length + 16);
for (let offset = 0; offset < length; offset += 4096) {
  const page = offset / 4096;
  if ((fixture === "sparse" || fixture === "left-sparse") && page % 16 !== 7) mask.fill(0, offset, offset + 4096);
  if (fixture.endsWith("-saturated") && page % 16 !== 7) mask.fill(255, offset, offset + 4096);
  if (fixture === "alternating" && page % 4 !== 3) mask.fill(page & 1 ? 255 : 0, offset, offset + 4096);
}
writeFileSync(out, input);
