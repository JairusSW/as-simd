import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const [plain, folded] = process.argv.slice(2).map(path => readFileSync(path));
assert.notDeepEqual(plain, folded, "The observable-scratch build should still fold comparisons");
for (const module of [plain, folded]) {
  const { instance: { exports: api } } = await WebAssembly.instantiate(module, {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const start = api.memory.grow(1) * 65536 + 1;
  const view = new DataView(api.memory.buffer);
  const units = [34, 65, 91, 0, 125, 34, 93, 90];
  units.forEach((unit, lane) => view.setUint16(start + lane * 2, unit, true));
  assert.equal(api.structural(start, 1), 5);
  assert.equal(BigInt.asUintN(64, api.laneHigh()), 0x000000000000ffffn);
  assert.equal(BigInt.asUintN(64, api.vectorHigh()), 0x0000ffffffffffffn);
  assert.equal(api.nonClosing(start, 1), 6);
  assert.equal(BigInt.asUintN(64, api.laneHigh()), 0x000000000000ffffn);
  assert.equal(BigInt.asUintN(64, api.vectorHigh()), 0xffff0000ffff0000n);
}
console.log("Both high-word scratch results matched before and after folding.");
