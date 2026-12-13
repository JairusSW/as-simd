import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";

const [path, sizeText, widthText, profile] = process.argv.slice(2);
const size = Number(sizeText);
const width = Number(widthText);
assert.ok(Number.isInteger(size) && size >= 64 && size % 64 === 0);
assert.ok(width === 1 || width === 2);
assert.ok(["equal", "rounded", "dense", "dense-tail"].includes(profile));
const memory = Buffer.alloc(size * 2 + 16);
const mask = width === 1 ? 255 : 65535;
let state = 0xa1f0bd22;
for (let i = 0; i < size; i += width) {
  state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
  const original = 1 + (state >>> 11) % mask;
  const dense = profile === "dense" || profile === "dense-tail" && i >= size * 7 / 8;
  const next = dense ? original ^ (1 << (8 * width - 1)) : profile === "rounded" ? original - 1 : original;
  memory.writeUIntLE(original, i, width);
  memory.writeUIntLE(next, size + 16 + i, width);
}
writeFileSync(path, memory);
