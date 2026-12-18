import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [control, candidate] = process.argv.slice(2);
const modules = [control, candidate].map(file => readFileSync(file));
assert.notDeepEqual(modules[0], modules[1]);
const variants = await Promise.all(modules.map(async module => {
  const { instance: { exports: api } } = await WebAssembly.instantiate(module, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  api.memory.grow(1);
  return api;
}));

const check = (value, addend, factor) => {
  for (const api of variants) {
    const expect = n => BigInt.asIntN(64, (value * n + addend) >> 64n);
    assert.equal(api.decimal(value, addend), expect(10n));
    assert.equal(api.largestSmall(value, addend), expect(0xffffffffn));
    assert.equal(api.large(value, addend), expect(0x100000001n));
    assert.equal(api.variable(value, factor, addend), expect(factor));
  }
};

const bounds = [0n, 1n, 0xffffffffn, 0x100000000n, 0x100000001n, 0x8000000000000000n, 0xffffffffffffffffn];
for (const value of bounds)
  for (const addend of bounds)
    for (const factor of bounds) check(value, addend, factor);
let state = 0xb44802c13bb78393n;
function random() {
  state = BigInt.asUintN(64, state * 0x5851f42d4c957f2dn + 0x14057b7ef767814fn);
  return state;
}
for (let i = 0; i < 10000; i++) check(random(), random(), random());

for (const api of variants) {
  const end = api.memory.buffer.byteLength;
  const data = new DataView(api.memory.buffer);
  data.setBigUint64(end - 16, 0xffffffffffffffffn, true);
  data.setBigUint64(end - 8, 17n, true);
  assert.equal(api.ordered(end - 16), 10n);
  assert.equal(data.getBigUint64(end - 16, true), 0n);
  data.setBigUint64(end - 8, 0xffffffffffffffffn, true);
  assert.throws(() => api.ordered(end - 8), WebAssembly.RuntimeError);
  assert.equal(data.getBigUint64(end - 8, true), 0n);
}
console.log("High-word products matched BigInt, including carry boundaries and ordered memory effects before traps.");
