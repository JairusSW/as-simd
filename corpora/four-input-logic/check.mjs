import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import b from "assemblyscript/binaryen";
import { fourInputRecipe } from "../../transform/lib/four-input-logic.js";
import { synthesizeTernaryLogic } from "../../transform/lib/ternary-logic.js";

const kernels = {
  priorityOverlay: (a, b, c, d) => d ? b : a && c,
  gatedDifference: (a, b, c, d) => a !== b && (c || d),
  blockedUnion: (a, b, c, d) => (a || b) && !(c && d),
};
function evaluate(recipe, assignment) {
  if (recipe.kind === "input") return !!(assignment & (1 << recipe.index));
  if (recipe.kind === "constant") return !!recipe.bits;
  const [a, b, mask] = recipe.args.map(child => evaluate(child, assignment));
  switch (recipe.op) {
    case "and": return a && b;
    case "andnot": return a && !b;
    case "or": return a || b;
    case "xor": return a !== b;
    case "not": return !a;
    case "select": return mask ? a : b;
  }
}
const assignments = Array.from({ length: 16 }, (_, index) =>
  Array.from({ length: 4 }, (_, bit) => (index >>> bit) & 1));
for (const cost of [0, 1, 3]) {
  for (const kernel of Object.values(kernels)) {
    const bits = assignments.reduce((mask, values, index) => mask | (Number(kernel(...values)) << index), 0);
    const recipe = fourInputRecipe(bits, cost);
    assert.ok(recipe);
    for (let index = 0; index < 16; index++)
      assert.equal(evaluate(recipe, index), !!(bits & (1 << index)));
  }
  for (let bits = 0; bits <= 0xffff; bits += 61) {
    const recipe = fourInputRecipe(bits, cost);
    if (recipe) for (let index = 0; index < 16; index++)
      assert.equal(evaluate(recipe, index), !!(bits & (1 << index)));
  }
}

const trap = b.parseText(`(module
  (memory $mem 1)
  (export "memory" (memory $mem))
  (func $write (export "write") (param $a i32) (param $b i32) (param $c i32) (param $d i32)
    (v128.store (i32.const 64)
      (v128.or
        (v128.and (v128.xor (v128.load (local.get $a)) (v128.load (local.get $b))) (v128.load (local.get $c)))
        (v128.xor (v128.load (local.get $d)) (v128.load (local.get $d)))))))`);
trap.setFeatures(trap.getFeatures() | b.Features.SIMD128);
const write = trap.getFunction("write");
const store = b.getFunctionInfo(write).body;
const original = b.getExpressionInfo(store).value;
const rewritten = synthesizeTernaryLogic(trap, write, original, true, 1, true);
assert.notEqual(rewritten, original);
b._BinaryenStoreSetValue(store, rewritten);
assert.ok(trap.validate());
const { instance: { exports: trapExports } } = await WebAssembly.instantiate(trap.emitBinary());
trap.dispose();
const trapBytes = new Uint8Array(trapExports.memory.buffer);
trapBytes.fill(29, 64, 80);
trapBytes.fill(45, 128, 144);
trapBytes.fill(255, 192, 208);
assert.throws(() => trapExports.write(128, 160, 192, 65528), WebAssembly.RuntimeError);
assert.deepEqual([...trapBytes.subarray(64, 80)], Array(16).fill(29));
trapExports.write(128, 160, 192, 256);
assert.deepEqual([...trapBytes.subarray(64, 80)], Array(16).fill(45));

const words = b.parseText(`(module
  (func $mask (export "mask") (param $a i64) (param $b i64) (param $c i64) (param $d i64) (result i64)
    (i64.or
      (i64.and (i64.xor (local.get $a) (local.get $b)) (local.get $c))
      (i64.and (i64.xor (local.get $a) (local.get $b)) (local.get $d)))))`);
const mask = words.getFunction("mask");
const wordBody = b.getFunctionInfo(mask).body;
const reducedWords = synthesizeTernaryLogic(words, mask, wordBody, false, 0, true);
assert.notEqual(reducedWords, wordBody);
b._BinaryenFunctionSetBody(mask, reducedWords);
assert.ok(words.validate());
const { instance: { exports: wordExports } } = await WebAssembly.instantiate(words.emitBinary());
words.dispose();
const planes = [0xaaaaaaaan, 0xccccccccn, 0xf0f0f0f0n, 0xff00ff00n];
assert.equal(wordExports.mask(...planes), (planes[0] ^ planes[1]) & (planes[2] | planes[3]));

const [dir, fast] = process.argv.slice(2);
const baseline = new Map();
const size = 8192;
let state = 0x82b7d921;
const input = Uint8Array.from({ length: size }, () => {
  state ^= state << 13;
  state ^= state >>> 17;
  state ^= state << 5;
  return state;
});
let reduced = 0;
for (const profile of ["plain", "control", "hand", "auto"]) {
  const bytes = readFileSync(dir + "/" + profile + ".wasm");
  const module = b.readBinary(bytes);
  const { instance: { exports } } = await WebAssembly.instantiate(bytes, {
    env: { abort() { throw Error("unexpected abort"); } },
  });
  const base = (exports.memory.grow(1) + 1) * 65536 - size;
  const observed = new Uint8Array(exports.memory.buffer, base, size);
  for (const [name, oracle] of Object.entries(kernels)) {
    const { value } = b.getExportInfo(module.getExport(name));
    const body = b.emitText(b.getFunctionInfo(module.getFunction(value)).body);
    const operations = body.match(/v128\.(?:and|andnot|or|xor|not|bitselect)\b/g)?.length ?? 0;
    const select = body.match(/v128\.bitselect\b/g)?.length ?? 0;
    const stores = body.match(/v128\.store\b/g)?.length ?? 0;
    assert.ok(stores > 0);
    const cost = (operations + (fast === "1" ? 0 : 2 * select)) / stores;
    if (profile === "control") baseline.set(name, cost);
    if (profile === "auto") {
      console.log(name, baseline.get(name), "→", cost);
      if (cost < baseline.get(name)) reduced++;
    }
    for (const [dst, a, b, c, d, blocks] of [
      [4200, 17, 1073, 2115, 3159, 0],
      [4200, 17, 1073, 2115, 3159, 65],
      [2115, 17, 1073, 2115, 3159, 65],
      [27, 17, 31, 55, 59, 71],
      [8000, 17, 1073, 2115, 3159, 13],
      [4200, 17, 1073, 2115, 8001, 13],
    ]) {
      const expected = input.slice();
      observed.set(expected);
      let block = 0;
      for (; block < blocks; block++) {
        const at = block * 16;
        if (Math.max(dst, a, b, c, d) + at + 16 > size) break;
        const row = Uint8Array.from({ length: 16 }, (_, lane) => {
          const inputs = [a, b, c, d].map(pointer => expected[pointer + at + lane]);
          let result = 0;
          for (let bit = 0; bit < 8; bit++)
            result |= Number(oracle(...inputs.map(x => (x >>> bit) & 1))) << bit;
          return result;
        });
        expected.set(row, dst + at);
      }
      const run = () => exports[name](base + dst, base + a, base + b, base + c, base + d, blocks);
      if (block < blocks) assert.throws(run, WebAssembly.RuntimeError);
      else run();
      assert.deepEqual(observed, expected, profile + "/" + name);
    }
  }
  module.dispose();
}
assert.ok(reduced, "the four-input schedule must shorten a loop");
