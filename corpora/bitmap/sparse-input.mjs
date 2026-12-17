import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";

const [payloadPath, output, lengthArg, densityArg, layout] = process.argv.slice(2);
const length = Number(lengthArg);
const density = Number(densityArg);
assert.ok(Number.isSafeInteger(length) && length > 0 && length % 64 === 0);
assert.ok(Number.isInteger(density) && density >= 0 && density <= 100);
assert.ok(!layout || [
  "neutral-probes", "dense-tail", "audio", "audio-runs", "audio-dense-tail", "audio-dense-head", "audio-bursts",
  "parity", "parity-dense-tail", "parity-probes", "bitmap", "bitmap-probes",
  "bitmap-intersection", "bitmap-intersection-probes",
].includes(layout));
const payload = readFileSync(payloadPath);
assert.ok(payload.length);

// Use the same source offsets as the application and Wago runners.
const bytes = Buffer.alloc(length * 2 + 16);
let state = 0x9e3779b9;
const audio = layout?.startsWith("audio");
const parity = layout?.startsWith("parity");
const bitmap = layout?.startsWith("bitmap");
const intersection = layout?.startsWith("bitmap-intersection");
const denseTail = layout === "dense-tail" || layout === "parity-dense-tail";
if (audio) assert.equal(payload.length % 2, 0);
for (let offset = 0; offset < length; offset += 64) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const active = layout === "audio-dense-head" ? offset < length / 4 :
    layout === "audio-bursts" ? offset < length / 8 || offset >= length / 2 && offset < length * 5 / 8 :
    layout === "audio-runs" && offset < length / 4 ? false :
    state % 100 < density || ((denseTail || layout === "audio-dense-tail") && offset >= length * 3 / 4);
  if (!active && !audio && !parity && !bitmap) continue;
  for (let j = 0; j < 64; ++j) {
    const value = payload[(offset + j) % payload.length];
    bytes[offset + j] = value;
    if (active) bytes[length + 16 + offset + j] = audio
      ? payload[(offset + j + 64) % payload.length] : value ^ 0x80;
    else if (parity) bytes[length + 16 + offset + j] = value;
    else if (intersection) bytes[length + 16 + offset + j] = 255;
  }
}
if (layout === "neutral-probes") {
  for (const offset of [0, length / 4, length / 2, length * 3 / 4]) {
    bytes.fill(0, offset, offset + 16);
    bytes.fill(0, length + 16 + offset, length + 32 + offset);
  }
} else if (layout === "parity-probes") {
  for (const offset of [0, length / 4, length / 2, length * 3 / 4])
    bytes.copyWithin(length + 16 + offset, offset, offset + 16);
} else if (layout === "bitmap-probes" || layout === "bitmap-intersection-probes") {
  for (const offset of [0, length / 4, length / 2, length * 3 / 4])
    bytes.fill(intersection ? 255 : 0, length + 16 + offset, length + 32 + offset);
}
writeFileSync(output, bytes);
