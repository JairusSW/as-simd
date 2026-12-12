import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const variants = process.argv.slice(2).map(file => new WebAssembly.Module(readFileSync(file)));
const instance = module => new WebAssembly.Instance(module, {
  env: { abort() { throw Error("AssemblyScript abort"); } },
}).exports;
assert.ok(variants.length >= 3);
const signed = (value, bits) => value << (32 - bits) >> (32 - bits);
const clampSigned = (value, bits) => {
  const top = 2 ** (bits - 1);
  return Math.max(-top, Math.min(top - 1, value));
};
const cases = [
  [8, a => Math.abs(signed(a, 8))],
  [16, a => Math.abs(signed(a, 16))],
  [32, a => Math.abs(a | 0)],
  [8, (a, b) => Math.min(a + b, 255)],
  [16, (a, b) => Math.min(a + b, 65535)],
  [8, (a, b) => Math.max(a - b, 0)],
  [16, (a, b) => Math.max(a - b, 0)],
  [8, (a, b) => Math.min(signed(a, 8), signed(b, 8))],
  [8, (a, b) => Math.max(a, b)],
  [16, (a, b) => Math.min(a, b)],
  [16, (a, b) => Math.max(signed(a, 16), signed(b, 16))],
  [32, (a, b) => Math.max(a, b)],
  [32, (a, b) => Math.min(a | 0, b | 0)],
  [8, a => a > 211 ? -1 : 0],
  [8, a => signed(a, 8) <= -45 ? -1 : 0],
  [8, a => 95 < a ? -1 : 0],
  [8, a => -45 >= signed(a, 8) ? -1 : 0],
  [16, a => a >= 65535 ? -1 : 0],
  [16, a => signed(a, 16) < -32768 ? -1 : 0],
  [32, a => 1 <= a ? -1 : 0],
  [32, a => (a | 0) > 2147483647 ? -1 : 0],
  [16, a => a < 64331 ? -1 : 0],
  [32, a => a >= 2147483648 ? -1 : 0],
  [8, a => a > 211 ? -1 : 0],
  [16, a => 55296 >= a ? -1 : 0],
  [8, a => Math.min(signed(a, 8), -45)],
  [8, a => Math.max(signed(a, 8), 23)],
  [16, a => Math.min(signed(a, 16), 11000)],
  [16, a => Math.max(signed(a, 16), -11000)],
  [16, a => Math.min(a, 55296)],
  [32, a => Math.max(a, 2147483648)],
  [32, a => Math.min(a | 0, -1)],
  [8, a => Math.min(211, a)],
  [8, a => Math.min(255, a + 24)],
  [8, a => Math.min(255, a + 211)],
  [8, a => Math.max(0, a - 24)],
  [8, a => Math.max(0, a - 211)],
  [16, a => Math.min(65535, a + 55296)],
  [16, a => Math.max(0, a - 65)],
  [8, a => clampSigned(signed(a, 8) + 24, 8)],
  [8, a => clampSigned(signed(a, 8) - 45, 8)],
  [8, a => clampSigned(signed(a, 8) - 127, 8)],
  [8, a => clampSigned(signed(a, 8) + 128, 8)],
  [16, a => clampSigned(signed(a, 16) - 32768, 16)],
  [16, a => clampSigned(signed(a, 16) + 4096, 16)],
  [16, a => clampSigned(signed(a, 16) - 65, 16)],
  [16, a => clampSigned(signed(a, 16) + 32768, 16)],
  [16, a => clampSigned(-32768 - signed(a, 16), 16)],
  [8, a => Math.min(91, Math.max(-56, signed(a, 8)))],
  [8, a => Math.max(16, Math.min(235, a))],
  [16, a => Math.max(-17000, Math.min(14000, signed(a, 16)))],
  [16, a => Math.min(61000, Math.max(260, a))],
  [32, a => Math.min(123456789, Math.max(-123456789, a | 0))],
  [32, a => Math.min(4294966296, Math.max(2147483648, a))],
  [16, () => 42],
  [8, () => 28],
  [8, () => 25],
  [16, (a, b) => Math.max(-17000, Math.min(signed(a, 16), signed(b, 16)))],
];
for (const [op, [bits, oracle]] of cases.entries()) {
  const bytes = bits / 8;
  const lanes = 16 / bytes;
  const mask = 2 ** bits - 1;
  const read = `getUint${bits}`, write = `setUint${bits}`;
  const edge = [0, 1, 2, mask >>> 1, (mask >>> 1) + 1, mask - 1, mask];
  for (const module of variants) {
    const api = instance(module);
    const base = api.__new(1024, 1);
    let view = new DataView(api.memory.buffer, base);
    for (let i = 0; i < 65536; i += lanes) {
      const left = 241, right = 407;
      const dst = i % 128 === 0 ? left - 3 : i % 128 === lanes ? right + 1 : 193;
      const expected = [];
      for (let lane = 0; lane < lanes; lane++) {
        const n = i + lane;
        const a = bits === 8 ? n >>> 8 : bits === 16 ? n :
          n < 64 ? edge[n % edge.length] : Math.imul(n, 2246822519) >>> 0;
        const b = bits === 8 ? n & 255 : n < 64 ? edge[Math.floor(n / edge.length) % edge.length] :
          (Math.imul(n, 3266489917) & mask) >>> 0;
        view[write](left + bytes * lane, a, true);
        view[write](right + bytes * lane, b, true);
        expected.push((oracle(a, b) & mask) >>> 0);
      }
      api.apply(op, base + dst, base + left, base + right);
      if (view.buffer !== api.memory.buffer) view = new DataView(api.memory.buffer, base);
      for (let lane = 0; lane < lanes; lane++)
        assert.equal(view[read](dst + bytes * lane, true), expected[lane], `op ${op}, lane ${i + lane}`);
    }
    const boundary = instance(module);
    const buffer = boundary.__new(1024, 1);
    boundary.memory.grow(1);
    const end = boundary.memory.buffer.byteLength;
    const last = new Uint8Array(boundary.memory.buffer, end - 64, 64);
    last.fill(0x9a);
    assert.throws(() => boundary.apply(op, end - 8, buffer + 241, buffer + 407), WebAssembly.RuntimeError);
    assert.throws(() => boundary.apply(op, end - 32, buffer + 241, end - 8), WebAssembly.RuntimeError);
    assert.ok(last.every(byte => byte === 0x9a), `partial store in op ${op}`);
  }
}
console.log("Packed lane arithmetic matched the independent oracle, including all byte pairs, aliases and traps.");
