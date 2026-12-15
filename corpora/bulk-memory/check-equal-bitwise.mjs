import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const modules = process.argv.slice(2);
const allocatedModule = modules[0] === "--allocated" ? modules.splice(0, 2)[1] : undefined;
assert.ok(modules.length >= 2);
const instantiate = async path => (await WebAssembly.instantiate(readFileSync(path), {
  env: { abort() { throw Error("AssemblyScript abort"); } },
})).instance.exports;
const apis = await Promise.all(modules.map(instantiate));
const size = 16384;
const initial = Uint8Array.from({ length: size }, (_, i) => (Math.imul(i * 29 ^ i >>> 3, 127) ^ i >>> 7) & 255);
for (const api of apis) api.memory.grow(1);
const allocated = allocatedModule && await instantiate(allocatedModule);
const allocation = allocated && allocated.__pin(allocated.__new(size + 1, 1)) + 1;

function run(api, name, base, offsets, count) {
  new Uint8Array(api.memory.buffer, base, size).set(initial);
  let value, trapped = false;
  try {
    value = api[name](...offsets.map(offset => base + offset), count);
  } catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError);
    trapped = true;
  }
  return { value, trapped, bytes: new Uint8Array(api.memory.buffer, base, size).slice() };
}

for (const [name, fn] of Object.entries(apis[0])) {
  if (typeof fn !== "function" || name.startsWith("__")) continue;
  const arity = fn.length - 1;
  const disjoint = Array.from({ length: arity }, (_, i) => 17 + i * 3072);
  const aliases = [disjoint];
  for (let i = 0; i < arity; i++) for (let j = i + 1; j < arity; j++) {
    const equal = disjoint.slice();
    equal[j] = equal[i];
    aliases.push(equal);
    for (const skew of [-17, -1, 1, 17]) {
      if (i === 0) {
        const overlap = equal.slice();
        const other = disjoint.findIndex((_, index) => index !== i && index !== j);
        overlap[other] = equal[0] + 32 + skew;
        // Both directions must leave the original forward loop when needed.
        overlap[i] = overlap[j] = equal[0] + 32;
        aliases.push(overlap);
      } else {
        const overlap = equal.slice();
        overlap[0] = equal[i] + skew;
        aliases.push(overlap);
        if (arity === 4) {
          const survivorOverlap = equal.slice();
          const survivor = disjoint.findIndex((_, index) => index !== 0 && index !== i && index !== j);
          survivorOverlap[survivor] = equal[0] + skew;
          aliases.push(survivorOverlap);
        }
      }
    }
  }
  aliases.push(disjoint.map(() => 1));
  const cases = [0, 1, 63, 64, 65, 129].flatMap(count => aliases.map(offsets => [offsets, count]));
  const ordinary = cases.length;
  for (const offsets of aliases.slice(0, 7)) for (const skew of [-1, 0, 1]) {
    cases.push([offsets.map(value => value === offsets.at(-1) ? size - 16 * 65 + skew : value), 65]);
    cases.push([offsets.map(value => value === offsets[0] ? size - 40 : value), 0x10000000]);
  }
  if (arity === 5) {
    // A zero result from equal update streams still requires both mask loads.
    for (const mask of [3, 4]) {
      const offsets = disjoint.slice();
      offsets[2] = offsets[1];
      offsets[mask] = size - 16 * 65 + 1;
      cases.push([offsets, 65]);
    }
  }

  for (const [i, [offsets, count]] of cases.entries()) {
    const label = `${name} ${offsets} ${count}`;
    const results = apis.map(api => run(api, name, api.memory.buffer.byteLength - size, offsets, count));
    for (const [j, result] of results.slice(1).entries())
      assert.deepEqual(result, results[0], `${modules[j + 1]} ${label}`);
    if (allocated && i < ordinary)
      assert.deepEqual(run(allocated, name, allocation, offsets, count), results[0], `${allocatedModule} ${label}`);
  }
}
console.log("Equal bitwise inputs preserve overlapping spans, boundary traps, and live cursors.");
