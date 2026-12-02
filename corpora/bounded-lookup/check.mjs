import assert from "node:assert/strict";
import { isUtf8 } from "node:buffer";
import { readFileSync } from "node:fs";

for (const file of process.argv.slice(2)) {
  const {
    instance: { exports: api },
  } = await WebAssembly.instantiate(readFileSync(file));
  const ptr = api.memory.grow(1) * 65536 + 3;
  const bytes = new Uint8Array(api.memory.buffer, ptr, 256);
  for (const blocks of [1, 2, 3, 4, 5, 7, 8, 9]) {
    const span = Buffer.from(bytes.buffer, ptr, blocks * 16);
    for (const sequence of [
      [0xc3, 0xb1],
      [0xe2, 0x82, 0xac],
      [0xf0, 0x9f, 0x8e, 0xb5],
      [0xc0, 0x80],
      [0xed, 0xa0, 0x80],
      [0xff],
    ]) {
      for (let i = 0; i < span.length; i++) {
        span.fill(65);
        span.set(sequence.slice(0, span.length - i), i);
        assert.equal(
          !!api.validateUtf8(ptr, blocks),
          isUtf8(span),
          file + " offset " + i,
        );
      }
    }
  }
}
console.log(
  "All UTF-8 validators matched Node on valid, malformed and truncated sequences across vector boundaries.",
);
