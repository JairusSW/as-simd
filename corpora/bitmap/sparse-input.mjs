import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [payloadPath, output, lengthArg, densityArg, layout] = process.argv.slice(2);
const length = Number(lengthArg);
const density = Number(densityArg);
assert.ok(Number.isSafeInteger(length) && length > 0 && length % 64 === 0);
assert.ok(Number.isInteger(density) && density >= 0 && density <= 100);
assert.ok(!layout || layout === "neutral-probes" || layout === "dense-tail" || layout === "audio");
const payload = readFileSync(payloadPath);
assert.ok(payload.length);

// Use the same source offsets as the application and Wago runners.
const bytes = Buffer.alloc(length * 2 + 16);
let state = 0x9e3779b9;
const audio = layout === "audio";
if (audio) assert.equal(payload.length % 2, 0);
for (let offset = 0; offset < length; offset += 64) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const active = state % 100 < density || (layout === "dense-tail" && offset >= length * 3 / 4);
  if (!active && !audio) continue;
  for (let j = 0; j < 64; ++j) {
    const value = payload[(offset + j) % payload.length];
    bytes[offset + j] = value;
    if (active) bytes[length + 16 + offset + j] = audio
      ? payload[(offset + j + 64) % payload.length] : value ^ 0x80;
  }
}
if (layout === "neutral-probes") {
  for (const offset of [0, length / 4, length / 2, length * 3 / 4]) {
    bytes.fill(0, offset, offset + 16);
    bytes.fill(0, length + 16 + offset, length + 32 + offset);
  }
}
writeFileSync(output, bytes);
