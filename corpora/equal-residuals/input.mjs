import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const [out, bytes, fixture] = process.argv.slice(2);
const size = Number(bytes);
assert.ok(Number.isSafeInteger(size) && size >= 65536 && size % 4096 === 0);
assert.ok(["matched", "striped", "dense"].includes(fixture));
const input = new Uint8Array(3 * size + 32);
let state = 0x671ca2f1;
for (let i = 0; i < input.length; ++i) {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  input[i] = state;
}
const second = input.subarray(size + 16, 2 * size + 16);
for (let offset = 0; offset < size; offset += 4096) {
  const page = offset / 4096;
  if (fixture === "matched" && page % 16 !== 7 || fixture === "striped" && page % 2 === 0)
    second.set(input.subarray(offset, offset + 4096), offset);
}
writeFileSync(out, input);
