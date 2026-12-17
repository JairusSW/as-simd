import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async (file) => {
  const { instance } = await WebAssembly.instantiate(readFileSync(file), {
    env: { abort() { throw new Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  const base = api.__pin(api.__new(8192, 1));
  return { file, base, ...api };
}));
assert.ok(variants.length);

function multiply(value, coefficient) {
  let product = 0;
  while (coefficient) {
    if (coefficient & 1) product ^= value;
    value = (value << 1) ^ (value & 128 ? 0x11d : 0);
    coefficient >>>= 1;
  }
  return product;
}

function update(bytes, p, q, before, after, blocks) {
  for (let block = 0; block < blocks; block++) {
    const offset = 16 * block;
    const delta = bytes.slice(before + offset, before + offset + 16).map(
      (value, lane) => value ^ bytes[after + offset + lane],
    );
    const oldP = bytes.slice(p + offset, p + offset + 16);
    bytes.set(delta.map((value, lane) => oldP[lane] ^ value), p + offset);
    const oldQ = bytes.slice(q + offset, q + offset + 16);
    bytes.set(delta.map((value, lane) => oldQ[lane] ^ multiply(value, 14)), q + offset);
  }
}

const input = Uint8Array.from({ length: 8192 }, (_, i) => (i * 43) ^ (i >> 3) ^ (i >> 7));
for (let i = 0; i < 256; i++) input[6301 + i] = input[4215 + i] ^ i;
for (const args of [
  [65, 2132, 4215, 6301, 0],
  [65, 2132, 4215, 6301, 1],
  [65, 2132, 4215, 6301, 19],
  [64, 2097, 4128, 6208, 113],
  [65, 66, 4215, 6301, 19],
  [66, 65, 4215, 6301, 19],
  [65, 65, 4215, 6301, 19],
  [65, 2132, 64, 6301, 19],
  [65, 2132, 4215, 2132, 19],
]) {
  const expected = input.slice();
  update(expected, ...args);
  for (const api of variants) {
    const { base } = api;
    new Uint8Array(api.memory.buffer, base, input.length).set(input);
    const [p, q, before, after, blocks] = args;
    api.updateParity(base + p, base + q, base + before, base + after, blocks);
    assert.deepEqual(new Uint8Array(api.memory.buffer, base, input.length), expected, `${api.file}: ${args.join(", ")}`);
  }
}

for (const api of variants) {
  const { base } = api;
  new Uint8Array(api.memory.buffer, base, input.length).set(input);
  const expected = input.slice();
  update(expected, 512, 1024, 2048, 4096, 1);
  assert.throws(() => api.updateParity(base + 512, -16, base + 2048, base + 4096, 1), WebAssembly.RuntimeError);
  assert.deepEqual(new Uint8Array(api.memory.buffer, base + 512, 32), expected.subarray(512, 544), api.file);
  api.__unpin(base);
}
