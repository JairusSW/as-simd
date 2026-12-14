import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [source, destination, size = "65536"] = process.argv.slice(2);
const length = Number(size);
assert.ok(Number.isSafeInteger(length) && length >= 32 && length % 32 === 0);
const payload = readFileSync(source);
assert.ok(payload.length);
const input = Buffer.alloc(2 * length + 16);
const second = input.subarray(length + 16);
for (let index = 0; index < length; index++) input[index] = payload[index % payload.length];
for (let offset = 0; offset < length; offset += 16) {
  if (offset % 32 === 0) {
    for (let lane = offset; lane < offset + 16; lane += 4) {
      input.writeUInt32LE(((input.readUInt32LE(lane) & 0x03ff03ff) | 0xdc00d800) >>> 0, lane);
    }
  }
  input.copy(second, offset, offset, offset + 16);
  if (offset % 32 !== 0) second[offset + ((offset >> 5) & 15)] ^= 1;
}
writeFileSync(destination, input);
