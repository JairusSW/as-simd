import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(1) * 65536;
  return { api, base };
}));
assert.ok(variants.length > 1);

function observe({ api, base }, input, src, dst) {
  const memory = new Uint8Array(api.memory.buffer, base, 65536);
  memory.fill(0xac);
  memory.set(input.subarray(0, memory.length - src), src);
  let result, trapped = false;
  try {
    result = api.utf8_to_utf16le(base + src, input.length, base + dst);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    trapped = true;
  }
  return { result, trapped, bytes: memory.slice() };
}

let cases = 0, traps = 0;
for (const heading of [0, 1, 63, 64, 65, 128, 192, 4608]) {
  const original = Buffer.from("A".repeat(heading) + "𐐷🚀".repeat(1024));
  for (const mutate of [-1, 0, Math.max(0, heading - 1), heading + 63, heading + 64]) {
    const input = Buffer.from(original);
    if (mutate >= 0) input[mutate] = 0xf5;
    for (const [src, dst] of [[1, 18001], [31, 29], [31, 32], [65536 - input.length + 1, 17997], [3, 65401]]) {
      const [reference, ...actual] = variants.map(variant => observe(variant, input, src, dst));
      for (const row of actual) assert.deepEqual(row, reference, `${heading}/${mutate}/${src}/${dst}`);
      cases++;
      if (reference.trapped) traps++;
    }
  }
}
console.log(`Sampled entry agreed across ${cases} heading, overlap and malformed cases, including ${traps} traps.`);
