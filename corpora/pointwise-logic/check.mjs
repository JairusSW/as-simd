import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const paths = process.argv.slice(2);
assert.ok(paths.length >= 2);
const kernels = ["xor3", "or3", "and3", "and_or", "xor_or", "andnot_xor", "bitselect"];
const variants = await Promise.all(paths.map(async (path) => {
  const { instance } = await WebAssembly.instantiate(readFileSync(path), {
    env: { abort() { throw Error("AssemblyScript abort"); } },
  });
  const api = instance.exports;
  for (const name of kernels) assert.equal(api[name].length, 5, `${path}: ${name}`);
  const base = api.__pin(api.__new(8192, 1));
  return { path, api, base };
}));

const cases = [];
for (const blocks of [0, 1, 2, 3, 4, 7, 8]) {
  for (const [dst, a, b, c] of [
    [1809, 1, 601, 1203], [1, 1, 601, 1203], [601, 1, 601, 1203],
    [1203, 1, 601, 1203], [9, 1, 601, 1203], [593, 1, 601, 1203],
    [1211, 1, 601, 1203], [1, 9, 601, 1203],
  ]) cases.push({ blocks, scratch: [dst, a, b, c] });
}
for (const [dst, a, b, c, blocks] of [
  [-128, -96, -64, -24, 2], [-24, -128, -96, -64, 2],
  [-128, -96, -64, -8, 1], [-128, -96, -8, -64, 1],
]) cases.push({ blocks, end: [dst, a, b, c] });

function run({ api, base }, name, test) {
  const memory = api.memory.buffer;
  const scratch = new Uint8Array(memory, base, 8192);
  const end = new Uint8Array(memory, memory.byteLength - 256, 256);
  for (let i = 0; i < scratch.length; i++) scratch[i] = (i * 73 + (i >> 3)) & 255;
  for (let i = 0; i < end.length; i++) end[i] = (i * 39 + 17) & 255;
  const origin = test.scratch ? base : memory.byteLength;
  const [dst, a, b, c] = test.scratch ?? test.end;
  let trapped = false;
  try { api[name](origin + dst, origin + a, origin + b, origin + c, test.blocks); }
  catch (error) {
    assert.ok(error instanceof WebAssembly.RuntimeError, String(error));
    trapped = true;
  }
  return { trapped, scratch: scratch.slice(), end: end.slice() };
}

for (const name of kernels) for (const test of cases) {
  const reference = run(variants[0], name, test);
  for (const variant of variants.slice(1))
    assert.deepEqual(run(variant, name, test), reference, `${variant.path}: ${name}: ${JSON.stringify(test)}`);
}
console.log(`${cases.length * kernels.length} overlap, unaligned, and trap cases agree across ${variants.length} modules.`);
