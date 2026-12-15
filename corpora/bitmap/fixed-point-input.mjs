import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const [path, length, profile] = process.argv.slice(2);
assert.ok(["pcm", "white", "binary", "dense", "zero", "prefix"].includes(profile));
const bytes = Buffer.alloc(Number(length));
assert.ok(bytes.length > 0 && bytes.length % 16 === 0);
let state = 0xae19063d;
for (let i = 0; i < bytes.length; ++i) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const byte = state >>> 24;
  if (profile === "pcm") bytes[i] = i % 2 ? byte & 127 : byte;
  else if (profile === "white" || profile === "prefix" && i < bytes.length / 4) bytes[i] = 255;
  else if (profile === "zero") bytes[i] = 0;
  else if (profile === "binary") bytes[i] = byte < 128 ? 0 : 255;
  else bytes[i] = byte;
}
writeFileSync(path, bytes);
