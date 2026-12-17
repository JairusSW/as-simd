import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const count = 65536;
const edges = [0, 1, 2, 32766, 32767, 32768, 32769, 65534, 65535];
const wideEdges = [0, 1, 2, 0x7ffffffe, 0x7fffffff, 0x80000000, 0x80000001, 0xfffffffe, 0xffffffff];
const checks = [
  ["brightening", Uint8Array, false],
  ["positivePcm", Uint16Array, true],
  ["increasedCounters", Uint32Array, false],
  ["signedDelta", Uint32Array, true],
];
for (const path of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  for (const [name, Word, signed] of checks) {
    const bytes = Word.BYTES_PER_ELEMENT;
    const span = bytes * count;
    const base = api.memory.grow(Math.ceil(span * 3 / 65536)) * 65536;
    const memory = api.memory.buffer;
    const out = new Word(memory, base, count);
    const a = new Word(memory, base + span, count);
    const b = new Word(memory, base + span * 2, count);
    let seed = 0x445e2678;
    const next = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
    const limits = bytes === 2 ? edges : wideEdges;
    const signedValue = bytes === 2 ? value => value << 16 >> 16 : value => value | 0;
    for (let i = 0; i < count; i++) {
      if (bytes === 1) {
        const pair = (i * 65521) & 65535;
        a[i] = pair >> 8;
        b[i] = pair & 255;
      } else if (i < limits.length ** 2) {
        a[i] = limits[Math.floor(i / limits.length)];
        b[i] = limits[i % limits.length];
      } else {
        a[i] = next() >>> (32 - bytes * 8);
        b[i] = (i % 5 === 0 ? a[i] : next() >>> (32 - bytes * 8));
      }
    }
    api[name](base, base + span, base + span * 2, span / 16);
    for (let i = 0; i < count; i++) {
      const lhs = signed ? signedValue(a[i]) : a[i];
      const rhs = signed ? signedValue(b[i]) : b[i];
      assert.equal(out[i], Math.max(0, lhs - rhs), `${path} ${name} ${i}`);
    }
  }
}
console.log("Positive lane deltas match scalar arithmetic across exhaustive byte pairs and wide endpoints.");
