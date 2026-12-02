import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const operations = [
  ["murmurFinalizer", 0xff51afd7ed558ccdn, 0xc4ceb9fe1a85ec53n, 33n, 33n],
  ["xxhFinalizer", 0xc2b2ae3d27d4eb4fn, 0x165667b19e3779f9n, 29n, 32n],
];
for (const file of process.argv.slice(2)) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(readFileSync(file));
  const start = api.memory.grow(1) * 65536 + 3;
  const view = new DataView(api.memory.buffer);
  const inputs = [0n, 1n, -1n, 1n << 63n];
  for (let i = 1n; i <= 256n; ++i) inputs.push(i * 0x9e3779b185ebca87n);
  inputs.forEach((x, i) => view.setBigUint64(start + i * 8, x, true));
  const dst = start + inputs.length * 8;
  for (const [name, first, second, middle, last] of operations) {
    api[name](dst, start, 0, inputs.length / 2);
    inputs.forEach((input, i) => {
      let x = BigInt.asUintN(64, input);
      x = BigInt.asUintN(64, (x ^ (x >> 33n)) * first);
      x = BigInt.asUintN(64, (x ^ (x >> middle)) * second);
      assert.equal(view.getBigUint64(dst + i * 8, true), x ^ (x >> last), file + " " + name);
    });
  }
}
