import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const files = process.argv.slice(2);
const defaultRange = files[0] === "--default-range";
if (defaultRange) files.shift();
const size = (defaultRange ? 20 : 6) * 65536;
let seed = 0xcc25103e;
const input = Uint8Array.from({ length: size }, () => {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return seed;
});
const cases = [];
for (const count of [0, 1, 3, 4, 127, 128, 129, 4095, 4096, 4097]) {
  const offsets = [1, 70019, 140037, 210055];
  cases.push([offsets, count]);
  for (const source of [1, 2, 3]) {
    cases.push([[offsets[source], ...offsets.slice(1)], count]);
    cases.push([[offsets[source] + 1, ...offsets.slice(1)], count]);
  }
}
for (const position of [0, 1, 2, 3]) {
  for (const beforeTrap of [0, 127, 4096]) {
    const offsets = [1, 70019, 140037, 210055];
    offsets[position] = size - 16 * beforeTrap - 15;
    cases.push([offsets, beforeTrap + 1]);
  }
}
cases.push([[1, 70019, 140037, 210055], 0xffffffff]);
if (defaultRange) {
  for (const count of [16383, 16384, 16385]) {
    cases.push([[1, 300019, 600037, 900055], count], [[900055, 300019, 600037, 900055], count]);
  }
}

const variants = await Promise.all(files.map(async path => {
  const { instance: { exports } } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("unexpected AssemblyScript abort"); } },
  });
  const base = exports.memory.grow(size / 65536) * 65536;
  return { exports, base, memory: new Uint8Array(exports.memory.buffer, base, size) };
}));
assert.ok(variants.length > 1);
function finish(value) {
  value = BigInt.asUintN(64, (value ^ (value >> 30n)) * 0xbf58476d1ce4e5b9n);
  value = BigInt.asUintN(64, (value ^ (value >> 27n)) * 0x94d049bb133111ebn);
  return value ^ (value >> 31n);
}
for (const [offsets, count] of cases) {
  const expected = input.slice();
  const view = new DataView(expected.buffer);
  const limit = Math.min(count, Math.floor((size - Math.max(...offsets)) / 16));
  for (let block = 0; block < limit; block++) {
    const [dst, colors, background, masks] = offsets.map(offset => offset + block * 16);
    const words = [0, 8].map(lane => {
      const color = view.getBigUint64(colors + lane, true);
      const back = view.getBigUint64(background + lane, true);
      const mask = view.getBigUint64(masks + lane, true);
      return finish((color & mask) | (back & ~mask));
    });
    view.setBigUint64(dst, words[0], true);
    view.setBigUint64(dst + 8, words[1], true);
  }
  for (const { exports, base, memory } of variants) {
    memory.set(input);
    const call = () => exports.maskedRuntimeFingerprint(...offsets.map(offset => base + offset), count);
    if (limit < count) assert.throws(call, WebAssembly.RuntimeError);
    else call();
    assert.deepEqual(memory, expected, `mask spans ${offsets.join(",")} for ${count} blocks`);
  }
}
console.log("Runtime masks matched the packed-word oracle for tails, aliases, and all four trapping spans.");
