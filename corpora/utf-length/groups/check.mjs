import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const variants = await Promise.all(files.map(async path => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("abort"); } },
  });
  const base = api.memory.grow(2) * 65536;
  return { api, base };
}));
assert.ok(variants.length > 1);

function check(words, length = words.length, atEnd = false) {
  const expected = words.length === length ? oracle(words) : undefined;
  let plain;
  for (const [i, { api, base }] of variants.entries()) {
    const pointer = atEnd ? api.memory.buffer.byteLength - words.length * 2 : base + 3;
    const view = new DataView(api.memory.buffer, pointer, words.length * 2);
    for (const [index, word] of words.entries()) view.setUint16(index * 2, word, true);
    let result;
    try {
      result = (api.utf8_length_from_utf16 ?? api.measureEncoded)(pointer, length);
    } catch (error) {
      assert.ok(error instanceof WebAssembly.RuntimeError);
      result = "trap";
    }
    if (i === 0) {
      plain = result;
      if (expected !== undefined) assert.equal(plain, expected);
    } else {
      assert.equal(result, plain, `${files[i]} input of ${words.length} units, length ${length}`);
    }
  }
}
function oracle(words) {
  let size = 0;
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (word < 0x80) size++;
    else if (word < 0x800) size += 2;
    else if (word < 0xd800 || word >= 0xe000) size += 3;
    else {
      if (word >= 0xdc00 || i + 1 === words.length) return 0;
      const low = words[++i];
      if (low < 0xdc00 || low >= 0xe000) return 0;
      size += 4;
    }
  }
  return size;
}
const set = [0, 0x7f, 0x80, 0x7ff, 0x800, 0xd7ff, 0xe000, 0xffff];
for (const n of [0, 31, 32, 33, 255, 256, 257, 511, 512, 1023, 1024, 1025, 2047, 2048, 4097]) {
  check(Array(n).fill(0));
  check(Array(n).fill(0xffff), n, true);
  check(Array.from({ length: n }, (_, i) => set[(i * 5 + 3) % set.length]));
}
for (let lane = 960; lane < 1088; lane++) {
  const words = Array(1200).fill(0x8240);
  words[lane] = 0xdbff;
  words[lane + 1] = 0xdfff;
  check(words);
  check(words, words.length, true);
  check(words, words.length + 31, true);
  words[lane + 1] = 0x31;
  check(words, words.length + 31, true);
  check(words);
  words[lane] = 0xdc00;
  check(words);
}
let state = 37;
for (let j = 0; j < 128; j++) {
  const words = [];
  while (words.length < 1500) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    if (state % 13 === 0) words.push(0xd800 | (state & 1023), 0xdc00 | (state >>> 10 & 1023));
    else words.push(set[(state >>> 28) & 7]);
  }
  check(words);
  if (j % 4 === 0) {
    words[(state >>> 16) % words.length] = 0xdfff;
    check(words);
  }
}
console.log("UTF-16 sizing variants matched byte lengths, invalid pairs, boundary pairs, and traps.");
