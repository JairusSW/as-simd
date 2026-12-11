import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [payloadPath, output, lengthArg, densityArg] = process.argv.slice(2);
const length = Number(lengthArg);
const density = Number(densityArg);
assert.ok(Number.isSafeInteger(length) && length > 0 && length % 64 === 0);
assert.ok(Number.isInteger(density) && density >= 0 && density <= 100);
const payload = readFileSync(payloadPath);
assert.ok(payload.length);

// Use the same source offsets as the application and Wago runners.
const bytes = Buffer.alloc(length * 2 + 16);
let state = 0x9e3779b9;
for (let offset = 0; offset < length; offset += 64) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  if (state % 100 >= density) continue;
  for (let j = 0; j < 64; ++j) {
    const value = payload[(offset + j) % payload.length];
    bytes[offset + j] = value;
    bytes[length + 16 + offset + j] = value ^ 0x80;
  }
}
writeFileSync(output, bytes);
