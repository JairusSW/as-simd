import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = await Promise.all(process.argv.slice(2).map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("abort"); } },
  });
  api.memory.grow(1);
  return { api, path };
}));
const includes = characters => byte => characters.includes(String.fromCharCode(byte));
const match = pattern => byte => pattern.test(String.fromCharCode(byte));
const predicates = {
  countEscapes: b => b < 32 || b === 34 || b === 92,
  csvSpecials: includes('",\n\r'),
  htmlTextEscapes: includes("<>&"),
  uriUnreserved: match(/[A-Za-z0-9._~-]/),
  hexDigits: match(/[0-9A-Fa-f]/),
  dnaCanonical: includes("ACGT"),
  utf8Codepoints: b => (b & 192) !== 128,
  base64Alphabet: match(/[A-Za-z0-9+/]/),
  jsonWhitespace: includes(" \t\r\n"),
  markdownEmphasisMarkers: includes("*_"),
  httpHeaderDelimiters: includes(":\r\n"),
};
const input = new Uint8Array(16 * 385);
for (const seed of [0, 10, 34, 42, 65, 128, 192, 255, "varying"]) {
  if (seed === "varying") {
    for (let i = 0; i < input.length; i++) input[i] = i * 73 + (i >>> 3);
  } else input.fill(seed);
  for (const { api } of variants)
    new Uint8Array(api.memory.buffer, api.memory.buffer.byteLength - input.length - 1, input.length).set(input);
  for (const blocks of [0, 1, 127, 128, 129, 255, 256, 257, 385]) {
    for (const [name, predicate] of Object.entries(predicates)) {
      let expected = 0;
      for (const byte of input.subarray(0, blocks * 16)) expected += Number(predicate(byte));
      for (const { api, path } of variants) {
        const src = api.memory.buffer.byteLength - input.length - 1;
        assert.equal(api[name](src, blocks), expected, `${name} ${blocks} ${seed} ${path}`);
      }
    }
  }
}
for (const { api, path } of variants) for (const name of Object.keys(predicates)) {
  const src = api.memory.buffer.byteLength - 2048;
  assert.doesNotThrow(() => api[name](src, 128), path);
  assert.throws(() => api[name](src + 1, 128), WebAssembly.RuntimeError, path);
  assert.throws(() => api[name](src, 129), WebAssembly.RuntimeError, path);
}
console.log("Batched counts matched scalar predicates, full byte accumulators, block tails and bounds traps.");
