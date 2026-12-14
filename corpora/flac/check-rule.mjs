import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const dir = (process.argv[3] ?? "build/corpora/flac") + "/";
const variants = await Promise.all(
  ["plain", process.argv[2] ?? "rule"].map(async (mode) => {
    const bytes = readFileSync(dir + "recurrence-" + mode + ".wasm");
    const {
      instance: { exports: api },
    } = await WebAssembly.instantiate(bytes);
    api.memory.grow(2);
    return api;
  }),
);
assert.match(
  readFileSync(
    dir + "recurrence-" + (process.argv[2] ?? "rule") + ".wat",
    "utf8",
  ),
  /i64.popcnt/,
);
const base = 123;
let seed = 123456789;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
}
const memory = new Uint8Array(variants[0].memory.buffer.byteLength);
for (let i = 0; i < memory.length; i++) memory[i] = random();
const table = new DataView(memory.buffer);
for (let i = 0; i < 256; i++) {
  let crc = i << 8;
  for (let k = 0; k < 8; k++)
    crc = ((crc << 1) ^ (crc & 0x8000 ? 0x8005 : 0)) & 65535;
  table.setUint16(base + 2 * i, crc, true);
}
for (const api of variants) new Uint8Array(api.memory.buffer).set(memory);
function check(t, p, end, state) {
  const result = variants.map((api) => {
    try {
      return api.checksum(t, p, end, state);
    } catch (e) {
      assert.ok(e instanceof WebAssembly.RuntimeError);
      return "trap";
    }
  });
  assert.equal(result[1], result[0], [t, p, end, state]);
}
for (const size of [
  0, 1, 2, 15, 16, 17, 511, 512, 513, 527, 528, 529, 4096, 8191,
])
  for (const p of [0, 123, 1739, 1740, 1741])
    check(base, p, p + size, random());
for (let i = 0; i < 256; i++) {
  for (const api of variants)
    new Uint8Array(api.memory.buffer)[base + 2 * i] ^= 1;
  check(base, 4096, 8192, random());
  for (const api of variants)
    new Uint8Array(api.memory.buffer)[base + 2 * i] ^= 1;
}
check(base, 0xffffffff, 1000, random());
check(base, memory.length - 4096, memory.length, random());
check(base, memory.length - 1, memory.length + 600, random());
check(0xfffffffa, 10, 700, random());
// Dense lane inputs keep the high terms live through successive stripes.
for (const api of variants) new Uint8Array(api.memory.buffer).fill(255, 4096, 12288);
for (const start of [4096, 4097, 4111])
  for (const length of [512, 513, 543, 544, 8192 - (start - 4096)])
    for (const state of [0, 0xffff, 0x8000, 0xfedcba98])
      check(base, start, start + length, state);
// Only entry zero is accessible. The original loop can still finish.
for (const api of variants) new Uint8Array(api.memory.buffer).fill(0);
check(memory.length - 2, 0, 1000, 0);
check(memory.length - 2, 0, 1000, 0xff00);
console.log(
  "CRC specialization matched complete accumulator bits, mutable and truncated tables, unaligned spans, short inputs and traps.",
);
